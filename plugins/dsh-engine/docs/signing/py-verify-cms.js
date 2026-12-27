/** 真实 PKCS#7 / CMS 密码学验签器（支持双签、ByteRange 校验、DER/X.509/RSA/ECDSA 验签与尾字节篡改检测）。 */
export const PY_VERIFY_PDF_SIG = `
import hashlib, json, re, sys
from datetime import datetime, timezone
from cryptography import x509
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec, padding, rsa

OID_LABELS = {
    '2.5.4.6': 'Country', '2.5.4.10': 'Organization', '2.5.4.11': 'Organizational Unit',
    '2.5.4.3': 'Common Name', '2.5.4.7': 'Locality', '2.5.4.8': 'State', '1.2.840.113549.1.9.1': 'Email Address',
}
DIGEST_OIDS = {
    '2.16.840.1.101.3.4.2.1': ('sha256', hashlib.sha256, hashes.SHA256),
    '2.16.840.1.101.3.4.2.2': ('sha384', hashlib.sha384, hashes.SHA384),
    '2.16.840.1.101.3.4.2.3': ('sha512', hashlib.sha512, hashes.SHA512),
    '1.3.14.3.2.26': ('sha1', hashlib.sha1, hashes.SHA1),
}
SIG_ALG_OIDS = {
    '1.2.840.113549.1.1.1': 'rsaEncryption',
    '1.2.840.113549.1.1.11': 'sha256WithRSAEncryption',
    '1.2.840.113549.1.1.12': 'sha384WithRSAEncryption',
    '1.2.840.113549.1.1.13': 'sha512WithRSAEncryption',
    '1.2.840.10045.4.3.2': 'ecdsa-with-SHA256',
    '1.2.840.10045.4.3.3': 'ecdsa-with-SHA384',
}

def read_len(buf, pos):
    if pos >= len(buf):
        raise ValueError('DER truncated length')
    first = buf[pos]
    pos += 1
    if first < 0x80:
        return first, pos
    n = first & 0x7f
    if n == 0 or pos + n > len(buf):
        raise ValueError('DER invalid length')
    return int.from_bytes(buf[pos:pos + n], 'big'), pos + n

def read_tlv(buf, pos):
    if pos >= len(buf):
        raise ValueError('DER truncated tag')
    tag = buf[pos]
    length, vstart = read_len(buf, pos + 1)
    vend = vstart + length
    if vend > len(buf):
        raise ValueError('DER element exceeds buffer')
    return tag, buf[pos:vend], buf[vstart:vend], vend

def iter_tlvs(buf):
    pos, out = 0, []
    while pos < len(buf):
        tag, raw, val, nxt = read_tlv(buf, pos)
        out.append((tag, raw, val))
        pos = nxt
    return out

def decode_oid(raw_bytes):
    if not raw_bytes:
        return ''
    first = raw_bytes[0]
    parts, val = [str(first // 40), str(first % 40)], 0
    for b in raw_bytes[1:]:
        val = (val << 7) | (b & 0x7f)
        if not (b & 0x80):
            parts.append(str(val))
            val = 0
    return '.'.join(parts)

def name_to_dict(xname):
    return {OID_LABELS.get(attr.oid.dotted_string, attr.oid.dotted_string): str(attr.value) for attr in xname}

def extract_sig_entries(pdf_bytes):
    entries = []
    for m in re.finditer(rb'/ByteRange\\s*\\[\\s*(-?\\d+)\\s+(-?\\d+)\\s+(-?\\d+)\\s+(-?\\d+)\\s*\\]', pdf_bytes):
        br = [int(m.group(i)) for i in range(1, 5)]
        win_start, win_end = max(0, m.start() - 1024), min(len(pdf_bytes), m.end() + 65536)
        window, rel_start, best_c = pdf_bytes[win_start:win_end], m.start() - win_start, None
        for cm in re.finditer(rb'/Contents\\s*<([0-9A-Fa-f\\s]*)>', window):
            dist = abs(cm.start() - rel_start)
            if best_c is None or dist < best_c[0]:
                best_c = (dist, cm.group(1))
        t_match = re.search(rb'/T\\s*\\(([^)]{1,128})\\)', pdf_bytes[max(0, m.start()-512):min(len(pdf_bytes), m.end()+512)])
        fname = t_match.group(1).decode('latin1', errors='replace') if t_match else f'Signature{len(entries)+1}'
        hex_str = re.sub(rb'\\s+', b'', best_c[1]).decode('ascii') if best_c else ''
        entries.append({'name': fname, 'byteRange': br, 'contentsHex': hex_str})
    return entries

def verify_one(pdf_bytes, entry, now_dt):
    br, total = entry['byteRange'], len(pdf_bytes)
    a, b, c, d = br
    if a < 0 or b <= 0 or c < 0 or d <= 0:
        return {'name': entry['name'], 'status': 'invalid', 'code': 'invalid_byterange', 'byteRange': br, 'mathValid': False, 'error': 'ByteRange 含非法负值或零长度'}
    if a + b > c:
        return {'name': entry['name'], 'status': 'invalid', 'code': 'overlapping_byterange', 'byteRange': br, 'mathValid': False, 'error': 'ByteRange 区间重叠或逆序'}
    if c + d > total:
        return {'name': entry['name'], 'status': 'invalid', 'code': 'byterange_out_of_bounds', 'byteRange': br, 'mathValid': False, 'error': 'ByteRange 超出文件字节长度'}
    unsigned_trailing = total - (c + d)
    modified_after_sign = unsigned_trailing > 0
    hex_str = entry['contentsHex'].rstrip('0')
    if len(hex_str) % 2 == 1:
        hex_str += '0'
    if not entry['contentsHex'] or not hex_str:
        return {'name': entry['name'], 'status': 'invalid', 'code': 'malformed_contents', 'byteRange': br, 'mathValid': False, 'error': '签名 /Contents 为空'}
    try:
        der = bytes.fromhex(entry['contentsHex'])
        tag, raw_ci, val_ci, _ = read_tlv(der, 0)
        if tag != 0x30:
            raise ValueError('ContentInfo not SEQUENCE')
    except Exception as e:
        return {'name': entry['name'], 'status': 'invalid', 'code': 'malformed_contents', 'byteRange': br, 'mathValid': False, 'error': f'签名 /Contents DER 解析失败：{e}'}

    try:
        ci_items = iter_tlvs(val_ci)
        if len(ci_items) < 2 or ci_items[0][0] != 0x06 or ci_items[1][0] != 0xA0:
            raise ValueError('Invalid CMS ContentInfo structure')
        ct_oid = decode_oid(ci_items[0][2])
        if ct_oid != '1.2.840.113549.1.7.2':
            raise ValueError(f'Unsupported CMS contentType OID: {ct_oid}')
        sd_tag, _, sd_val, _ = read_tlv(ci_items[1][2], 0)
        if sd_tag != 0x30:
            raise ValueError('SignedData not SEQUENCE')
        signer_infos_bytes, certs_bytes = None, None
        for tag_i, raw_i, val_i in iter_tlvs(sd_val):
            if tag_i == 0xA0:
                certs_bytes = val_i
            elif tag_i == 0x31:
                signer_infos_bytes = val_i
        if signer_infos_bytes is None:
            raise ValueError('Missing signerInfos in SignedData')
        si_list = iter_tlvs(signer_infos_bytes)
        if not si_list or si_list[0][0] != 0x30:
            raise ValueError('Empty signerInfos')
        si_fields = iter_tlvs(si_list[0][2])
        idx = 2
        if si_fields[idx][0] != 0x30:
            raise ValueError('Missing digestAlgorithm')
        dig_oid = decode_oid(iter_tlvs(si_fields[idx][2])[0][2])
        if dig_oid not in DIGEST_OIDS:
            return {'name': entry['name'], 'status': 'invalid', 'code': 'unsupported_algorithm', 'byteRange': br, 'digestOid': dig_oid, 'mathValid': False, 'error': f'不支持的摘要算法 OID：{dig_oid}'}
        dig_name, hash_fn, crypto_hash_cls = DIGEST_OIDS[dig_oid]
        idx += 1
        signed_attrs_raw, signed_attrs_val = None, None
        if idx < len(si_fields) and si_fields[idx][0] == 0xA0:
            signed_attrs_raw, signed_attrs_val = si_fields[idx][1], si_fields[idx][2]
            idx += 1
        if idx >= len(si_fields) or si_fields[idx][0] != 0x30:
            raise ValueError('Missing signatureAlgorithm')
        sig_alg_oid = decode_oid(iter_tlvs(si_fields[idx][2])[0][2])
        if sig_alg_oid not in SIG_ALG_OIDS:
            return {'name': entry['name'], 'status': 'invalid', 'code': 'unsupported_algorithm', 'byteRange': br, 'sigAlgOid': sig_alg_oid, 'mathValid': False, 'error': f'不支持的签名算法 OID：{sig_alg_oid}'}
        idx += 1
        if idx >= len(si_fields) or si_fields[idx][0] != 0x04:
            raise ValueError('Missing signature OCTET STRING')
        sig_bytes = si_fields[idx][2]
        certs = [x509.load_der_x509_certificate(craw) for ctag, craw, _ in (iter_tlvs(certs_bytes) if certs_bytes else []) if ctag == 0x30]
        if not certs:
            return {'name': entry['name'], 'status': 'invalid', 'code': 'no_certificate', 'byteRange': br, 'mathValid': False, 'error': '签名内缺少 X.509 证书'}
        signer_cert = certs[0]
        signed_data_bytes = pdf_bytes[a:a + b] + pdf_bytes[c:c + d]
        computed_digest = hash_fn(signed_data_bytes).digest()
        digest_ok, to_verify = True, signed_data_bytes
        if signed_attrs_val is not None:
            found_md = None
            for _, _, aval in iter_tlvs(signed_attrs_val):
                aitems = iter_tlvs(aval)
                if len(aitems) >= 2 and aitems[0][0] == 0x06 and decode_oid(aitems[0][2]) == '1.2.840.113549.1.9.4':
                    md_vals = iter_tlvs(aitems[1][2])
                    if md_vals and md_vals[0][0] == 0x04:
                        found_md = md_vals[0][2]
            if found_md is None or found_md != computed_digest:
                digest_ok = False
            to_verify = b'\\x31' + signed_attrs_raw[1:]
        pub = signer_cert.public_key()
        crypto_ok = False
        try:
            if isinstance(pub, rsa.RSAPublicKey):
                pub.verify(sig_bytes, to_verify, padding.PKCS1v15(), crypto_hash_cls())
                crypto_ok = True
            elif isinstance(pub, ec.EllipticCurvePublicKey):
                pub.verify(sig_bytes, to_verify, ec.ECDSA(crypto_hash_cls()))
                crypto_ok = True
            else:
                return {'name': entry['name'], 'status': 'invalid', 'code': 'unsupported_algorithm', 'byteRange': br, 'mathValid': False, 'error': '不支持的公钥类型'}
        except Exception:
            crypto_ok = False
        math_valid = bool(digest_ok and crypto_ok)
        nb, na = signer_cert.not_valid_before_utc, signer_cert.not_valid_after_utc
        time_valid = bool(nb <= now_dt <= na)
        is_self_signed = signer_cert.subject == signer_cert.issuer
        chain_status = 'UNKNOWN' if is_self_signed else 'UNVERIFIED'
        if not math_valid:
            status, code = 'invalid', ('digest_mismatch' if not digest_ok else 'signature_crypto_failed')
        elif not time_valid:
            status, code = 'expired_cert', 'cert_expired'
        else:
            status, code = 'valid', 'math_valid'
        return {
            'name': entry['name'], 'status': status, 'code': code, 'mathValid': math_valid, 'digestMatch': digest_ok,
            'cryptoVerified': crypto_ok, 'timeValid': time_valid, 'chainStatus': chain_status, 'selfSigned': is_self_signed,
            'byteRange': br, 'coveredBytes': b + d, 'totalBytes': total, 'unsignedTrailingBytes': unsigned_trailing,
            'modifiedAfterSign': modified_after_sign, 'digestAlgorithm': dig_name, 'digestOid': dig_oid,
            'sigAlgorithm': SIG_ALG_OIDS[sig_alg_oid], 'sigAlgOid': sig_alg_oid,
            'certificateSubject': name_to_dict(signer_cert.subject), 'certificateIssuer': name_to_dict(signer_cert.issuer),
            'serialNumber': format(signer_cert.serial_number, 'X'), 'notBefore': nb.isoformat(), 'notAfter': na.isoformat(),
            'computedByteRangeDigest': computed_digest.hex(),
        }
    except Exception as e:
        return {'name': entry['name'], 'status': 'invalid', 'code': 'cms_parse_failed', 'byteRange': br, 'mathValid': False, 'error': str(e)}

path = sys.argv[1]
expected_hash = (sys.argv[2] if len(sys.argv) > 2 else '').strip().lower()
pdf_bytes = open(path, 'rb').read()
doc_sha = hashlib.sha256(pdf_bytes).hexdigest()
results = [verify_one(pdf_bytes, e, datetime.now(timezone.utc)) for e in extract_sig_entries(pdf_bytes)]
hash_cmp = 'not_compared' if not expected_hash else ('match' if expected_hash == doc_sha else 'mismatch')
all_math = len(results) > 0 and all(r.get('mathValid') for r in results)
all_time = len(results) > 0 and all(r.get('timeValid') for r in results)
any_modified = any(r.get('modifiedAfterSign') for r in results)
all_chain_trusted = len(results) > 0 and all(r.get('chainStatus') == 'TRUSTED' for r in results)
all_green = bool(all_math and all_time and not any_modified and hash_cmp == 'match' and all_chain_trusted)
print(json.dumps({
    'ok': True, 'documentSha256': doc_sha, 'expectedHash': expected_hash or None, 'hashComparison': hash_cmp,
    'signatureCount': len(results), 'signatures': results, 'allMathValid': all_math, 'allTimeValid': all_time,
    'modifiedAfterSign': any_modified, 'allGreen': all_green, 'verifierEngine': 'python-cryptography-cms',
}))
`
