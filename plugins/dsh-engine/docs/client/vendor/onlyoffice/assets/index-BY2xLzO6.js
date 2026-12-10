const __vite__mapDeps = (
  i,
  m = __vite__mapDeps,
  d = m.f || (m.f = ['./agent-plugin-BpTYAMKY.js', './error-D9MtuG9s.js'])
) => i.map((i) => d[i])
;(function () {
  let e = document.createElement(`link`).relList
  if (e && e.supports && e.supports(`modulepreload`)) return
  for (let e of document.querySelectorAll(`link[rel="modulepreload"]`)) n(e)
  new MutationObserver((e) => {
    for (let t of e)
      if (t.type === `childList`)
        for (let e of t.addedNodes) e.tagName === `LINK` && e.rel === `modulepreload` && n(e)
  }).observe(document, { childList: !0, subtree: !0 })
  function t(e) {
    let t = {}
    return (
      e.integrity && (t.integrity = e.integrity),
      e.referrerPolicy && (t.referrerPolicy = e.referrerPolicy),
      e.crossOrigin === `use-credentials`
        ? (t.credentials = `include`)
        : e.crossOrigin === `anonymous`
          ? (t.credentials = `omit`)
          : (t.credentials = `same-origin`),
      t
    )
  }
  function n(e) {
    if (e.ep) return
    e.ep = !0
    let n = t(e)
    fetch(e.href, n)
  }
})()
var e = class {
    _events = new Map()
    tap = (e, t) => {
      this._events.get(e) &&
        e !== Symbol.for(`NEW_LISTENER`) &&
        this.call(Symbol.for(`NEW_LISTENER`), e)
      let n = this._events.get(e) || new Set()
      return (
        typeof t == `function` ? n.add({ name: e, callback: t }) : n.add(t),
        this._events.set(e, n),
        this
      )
    }
    call = (e, ...t) => (
      (this._events.get(e) || new Set()).forEach((e) => {
        let { callback: n } = e
        n(...t)
      }),
      this
    )
    callSync = async (e, ...t) => {
      let n = this._events.get(e) || new Set()
      for (let e of n) {
        let { callback: n } = e
        await n(...t)
      }
      return this
    }
    once = (e, t) => {
      let n
      if (typeof t == `function`)
        n = {
          name: e,
          callback: (...r) => {
            ;(t(...r), this.off(e, n))
          },
          initialCallback: t
        }
      else {
        let { callback: r } = t
        n = {
          name: e,
          callback: (...t) => {
            ;(r(...t), this.off(e, n))
          },
          initialCallback: r
        }
      }
      return (this.tap(e, n), this)
    }
    off = (e, t) => {
      let n = [...(this._events.get(e) || new Set())].filter((e) => {
        if (typeof t == `function`) return e.callback !== t && e.initialCallback !== t
        {
          let { callback: n } = t
          return e.callback !== n && e.initialCallback !== n
        }
      })
      return (this._events.set(e, new Set(n)), this)
    }
  },
  t = (e = 8) =>
    Math.random()
      .toString(36)
      .substring(2, e + 2),
  n = class extends Error {
    code
    constructor(e, t) {
      ;(super(e), (this.code = t), (this.name = `MessageCodecError`))
    }
  },
  r = {
    encode(e) {
      try {
        let t = JSON.stringify(e),
          n = new TextEncoder().encode(t),
          r = ``,
          i = 32768
        for (let e = 0; e < n.length; e += i)
          r += String.fromCharCode.apply(null, Array.from(n.subarray(e, e + i)))
        return btoa(r)
      } catch {
        return ``
      }
    },
    decode(e) {
      try {
        let t = atob(e),
          n = new Uint8Array(t.length)
        for (let e = 0; e < t.length; e++) n[e] = t.charCodeAt(e)
        let r = new TextDecoder().decode(n)
        return JSON.parse(r)
      } catch {
        return null
      }
    },
    async encodeFile(e) {
      try {
        let t = await e.arrayBuffer()
        return this.encode({
          type: `File`,
          name: e.name,
          mimeType: e.type,
          size: e.size,
          lastModified: e.lastModified,
          content: new Uint8Array(t)
        })
      } catch (e) {
        throw new n(
          `Failed to encode file: ${e instanceof Error ? e.message : `Unknown error`}`,
          `FILE_ENCODE_ERROR`
        )
      }
    },
    decodeFile(e) {
      try {
        let t = this.decode(e)
        if (t.type !== `File`)
          throw new n(`Expected File type but got ${t.type}`, `INVALID_FILE_TYPE`)
        let r = t,
          i = r.content instanceof Uint8Array ? r.content.buffer.slice(0) : r.content
        return new File([i], r.name, { type: r.mimeType, lastModified: r.lastModified })
      } catch (e) {
        throw e instanceof n
          ? e
          : new n(
              `Failed to decode file: ${e instanceof Error ? e.message : `Unknown error`}`,
              `FILE_DECODE_ERROR`
            )
      }
    },
    async encodeBlob(e) {
      try {
        let t = await e.arrayBuffer()
        return this.encode({
          type: `Blob`,
          mimeType: e.type,
          size: e.size,
          content: new Uint8Array(t)
        })
      } catch (e) {
        throw new n(
          `Failed to encode blob: ${e instanceof Error ? e.message : `Unknown error`}`,
          `BLOB_ENCODE_ERROR`
        )
      }
    },
    decodeBlob(e) {
      try {
        let t = this.decode(e)
        if (t.type !== `Blob`)
          throw new n(`Expected Blob type but got ${t.type}`, `INVALID_BLOB_TYPE`)
        let r = t,
          i = r.content instanceof Uint8Array ? r.content.buffer.slice(0) : r.content
        return new Blob([i], { type: r.mimeType })
      } catch (e) {
        throw e instanceof n
          ? e
          : new n(
              `Failed to decode blob: ${e instanceof Error ? e.message : `Unknown error`}`,
              `BLOB_DECODE_ERROR`
            )
      }
    },
    encodeDate(e) {
      try {
        return this.encode({ type: `Date`, value: e.toISOString() })
      } catch (e) {
        throw e
      }
    },
    decodeDate(e) {
      try {
        let t = this.decode(e)
        if (t.type !== `Date`) throw Error(`Invalid encoded Date data`)
        return new Date(t.value)
      } catch (e) {
        throw e
      }
    },
    encodeRegExp(e) {
      try {
        return this.encode({ type: `RegExp`, source: e.source, flags: e.flags })
      } catch (e) {
        throw e
      }
    },
    decodeRegExp(e) {
      try {
        let t = this.decode(e)
        if (t.type !== `RegExp`) throw Error(`Invalid encoded RegExp data`)
        return new RegExp(t.source, t.flags)
      } catch (e) {
        throw e
      }
    },
    encodeMap(e) {
      try {
        return this.encode({ type: `Map`, value: Array.from(e.entries()) })
      } catch (e) {
        throw e
      }
    },
    decodeMap(e) {
      try {
        let t = this.decode(e)
        if (t.type !== `Map`) throw Error(`Invalid encoded Map data`)
        return new Map(t.value)
      } catch (e) {
        throw e
      }
    },
    encodeSet(e) {
      try {
        return this.encode({ type: `Set`, value: Array.from(e) })
      } catch (e) {
        throw e
      }
    },
    decodeSet(e) {
      try {
        let t = this.decode(e)
        if (t.type !== `Set`) throw Error(`Invalid encoded Set data`)
        return new Set(t.value)
      } catch (e) {
        throw e
      }
    },
    encodeError(e) {
      try {
        return this.encode({ type: `Error`, name: e.name, message: e.message, stack: e.stack })
      } catch (e) {
        throw e
      }
    },
    decodeError(e) {
      try {
        let t = this.decode(e)
        if (t.type !== `Error`) throw Error(`Invalid encoded Error data`)
        let n = Error(t.message)
        return ((n.name = t.name), (n.stack = t.stack), n)
      } catch (e) {
        throw e
      }
    },
    encodeArrayBuffer(e) {
      try {
        return this.encode({ type: `ArrayBuffer`, value: Array.from(new Uint8Array(e)) })
      } catch (e) {
        throw e
      }
    },
    decodeArrayBuffer(e) {
      try {
        let t = this.decode(e)
        if (t.type !== `ArrayBuffer`) throw Error(`Invalid encoded ArrayBuffer data`)
        return new Uint8Array(t.value).buffer
      } catch (e) {
        throw e
      }
    },
    encodeTypedArray(e) {
      try {
        return this.encode({
          type: `TypedArray`,
          constructor: e.constructor.name,
          value: Array.from(new Uint8Array(e.buffer, e.byteOffset, e.byteLength))
        })
      } catch {
        return ``
      }
    },
    decodeTypedArray(e) {
      try {
        let t = this.decode(e)
        if (t.type !== `TypedArray`) throw Error(`Invalid encoded TypedArray data`)
        return new window[t.constructor](t.value)
      } catch (e) {
        throw e
      }
    },
    async encodeFileChunked(e, t = 16384) {
      try {
        if (t <= 0) throw new n(`Chunk size must be greater than 0`, `INVALID_CHUNK_SIZE`)
        let r = Math.ceil(e.size / t),
          i = []
        for (let n = 0; n < r; n++) {
          let a = n * t,
            o = Math.min(a + t, e.size),
            s = await e.slice(a, o).arrayBuffer(),
            c = String.fromCharCode.apply(null, Array.from(new Uint8Array(s)))
          i.push({
            name: e.name,
            type: e.type,
            size: e.size,
            lastModified: e.lastModified,
            totalChunks: r,
            chunkIndex: n,
            data: c
          })
        }
        return i
      } catch (e) {
        throw e instanceof n
          ? e
          : new n(
              `Failed to encode file chunks: ${e instanceof Error ? e.message : `Unknown error`}`,
              `FILE_CHUNK_ENCODE_ERROR`
            )
      }
    },
    async decodeFileChunked(e) {
      try {
        if (!e.length) throw new n(`No chunks provided`, `NO_CHUNKS`)
        let { type: t, lastModified: r, totalChunks: i } = e[0]
        if (e.length !== i)
          throw new n(`Missing chunks. Expected ${i}, got ${e.length}`, `INCOMPLETE_CHUNKS`)
        e.sort((e, t) => e.chunkIndex - t.chunkIndex)
        for (let t = 0; t < e.length; t++)
          if (e[t].chunkIndex !== t)
            throw new n(`Invalid chunk index at position ${t}`, `INVALID_CHUNK_ORDER`)
        let a = await Promise.all(
            e.map(async (e) => {
              let t = e.data,
                n = new Uint8Array(t.length)
              for (let e = 0; e < t.length; e++) n[e] = t.charCodeAt(e)
              return n
            })
          ),
          o = e.reduce((e, t) => e + t.data.length, 0),
          s = new Uint8Array(o),
          c = 0
        for (let e of a) (s.set(e, c), (c += e.length))
        return new File([s.buffer.slice(0)], e[0].name, { type: t, lastModified: r })
      } catch (e) {
        throw e instanceof n
          ? e
          : new n(
              `Failed to decode file chunks: ${e instanceof Error ? e.message : `Unknown error`}`,
              `FILE_CHUNK_DECODE_ERROR`
            )
      }
    }
  },
  i = new Map([
    [`.ez`, `application/andrew-inset`],
    [`.aw`, `application/applixware`],
    [`.txt`, `text/plain`],
    [`.ez`, `application/andrew-inset`],
    [`.aw`, `application/applixware`],
    [`.atom`, `application/atom+xml`],
    [`.atomcat`, `application/atomcat+xml`],
    [`.atomsvc`, `application/atomsvc+xml`],
    [`.ccxml`, `application/ccxml+xml`],
    [`.cu`, `application/cu-seeme`],
    [`.davmount`, `application/davmount+xml`],
    [`.ecma`, `application/ecmascript`],
    [`.emma`, `application/emma+xml`],
    [`.epub`, `application/epub+zip`],
    [`.pfr`, `application/font-tdpfr`],
    [`.stk`, `application/hyperstudio`],
    [`.jar`, `application/java-archive`],
    [`.ser`, `application/java-serialized-object`],
    [`.class`, `application/java-vm`],
    [`.js`, `application/javascript`],
    [`.jsx`, `application/javascript`],
    [`.ts`, `application/javascript`],
    [`.tsx`, `application/javascript`],
    [`.json`, `application/json`],
    [`.lostxml`, `application/lost+xml`],
    [`.hqx`, `application/mac-binhex40`],
    [`.cpt`, `application/mac-compactpro`],
    [`.mrc`, `application/marc`],
    [`.ma,`, `application/mathematica`],
    [`.nb`, `application/mathematica`],
    [`.mb`, `application/mathematica`],
    [`.mathml`, `application/mathml+xml`],
    [`.mbox`, `application/mbox`],
    [`.mscml`, `application/mediaservercontrol+xml`],
    [`.mp4s`, `application/mp4`],
    [`.doc`, `application/msword`],
    [`.dot`, `application/msword`],
    [`.mxf`, `application/mxf`],
    [`.oda`, `application/oda`],
    [`.opf`, `application/oebps-package+xml`],
    [`.ogx`, `application/ogg`],
    [`.onetoc`, `application/onenote`],
    [`.onetoc2`, `application/onenote`],
    [`.onetmp`, `application/onenote`],
    [`.onepkg`, `application/onenote`],
    [`.xer`, `application/patch-ops-error+xml`],
    [`.pdf`, `application/pdf`],
    [`.pgp`, `application/pgp-encrypted`],
    [`.asc`, `application/pgp-signature`],
    [`.sig`, `application/pgp-signature`],
    [`.prf`, `application/pics-rules`],
    [`.p10`, `application/pkcs10`],
    [`.p7c`, `application/pkcs7-mime`],
    [`.p7m`, `application/pkcs7-mime`],
    [`.p7s`, `application/pkcs7-signature`],
    [`.cer`, `application/pkix-cert`],
    [`.crl`, `application/pkix-crl`],
    [`.pkipath`, `application/pkix-pkipath`],
    [`.pki`, `application/pkixcmp`],
    [`.pls`, `application/pls+xml`],
    [`.ai`, `application/postscript`],
    [`.eps`, `application/postscript`],
    [`.ps`, `application/postscript`],
    [`.cww`, `application/prs.cww`],
    [`.rdf`, `application/rdf+xml`],
    [`.rif`, `application/reginfo+xml`],
    [`.rnc`, `application/relax-ng-compact-syntax`],
    [`.rl`, `application/resource-lists+xml`],
    [`.rld`, `application/resource-lists-diff+xml`],
    [`.rs`, `application/rls-services+xml`],
    [`.rsd`, `application/rsd+xml`],
    [`.rss`, `application/rss+xml`],
    [`.rtf`, `application/rtf`],
    [`.sbml`, `application/sbml+xml`],
    [`.scq`, `application/scvp-cv-request`],
    [`.scs`, `application/scvp-cv-response`],
    [`.spq`, `application/scvp-vp-request`],
    [`.spp`, `application/scvp-vp-response`],
    [`.sdp`, `application/sdp`],
    [`.setpay`, `application/set-payment-initiation`],
    [`.setreg`, `application/set-registration-initiation`],
    [`.shf`, `application/shf+xml`],
    [`.smil`, `application/smil+xml`],
    [`.smi`, `application/smil+xml`],
    [`.rq`, `application/sparql-query`],
    [`.srx`, `application/sparql-results+xml`],
    [`.gram`, `application/srgs`],
    [`.grxml`, `application/srgs+xml`],
    [`.ssml`, `application/ssml+xml`],
    [`.plb`, `application/vnd.3gpp.pic-bw-large`],
    [`.psb`, `application/vnd.3gpp.pic-bw-small`],
    [`.pvb`, `application/vnd.3gpp.pic-bw-var`],
    [`.tcap`, `application/vnd.3gpp2.tcap`],
    [`.pwn`, `application/vnd.3m.post-it-notes`],
    [`.aso`, `application/vnd.accpac.simply.aso`],
    [`.imp`, `application/vnd.accpac.simply.imp`],
    [`.acu`, `application/vnd.acucobol`],
    [`.atc`, `application/vnd.acucorp`],
    [`.acutc`, `application/vnd.acucorp`],
    [`.air`, `application/vnd.adobe.air-application-installer-package+zip`],
    [`.xdp`, `application/vnd.adobe.xdp+xml`],
    [`.xfdf`, `application/vnd.adobe.xfdf`],
    [`.azf`, `application/vnd.airzip.filesecure.azf`],
    [`.azs`, `application/vnd.airzip.filesecure.azs`],
    [`.azw`, `application/vnd.amazon.ebook`],
    [`.acc`, `application/vnd.americandynamics.acc`],
    [`.ami`, `application/vnd.amiga.ami`],
    [`.apk`, `application/vnd.android.package-archive`],
    [`.cii`, `application/vnd.anser-web-certificate-issue-initiation`],
    [`.fti`, `application/vnd.anser-web-funds-transfer-initiation`],
    [`.atx`, `application/vnd.antix.game-component`],
    [`.mpkg`, `application/vnd.apple.installer+xml`],
    [`.swi`, `application/vnd.arastra.swi`],
    [`.aep`, `application/vnd.audiograph`],
    [`.mpm`, `application/vnd.blueice.multipass`],
    [`.bmi`, `application/vnd.bmi`],
    [`.rep`, `application/vnd.businessobjects`],
    [`.cdxml`, `application/vnd.chemdraw+xml`],
    [`.mmd`, `application/vnd.chipnuts.karaoke-mmd`],
    [`.cdy`, `application/vnd.cinderella`],
    [`.cla`, `application/vnd.claymore`],
    [`.c4u`, `application/vnd.clonk.c4group`],
    [`.c4p`, `application/vnd.clonk.c4group`],
    [`.c4f`, `application/vnd.clonk.c4group`],
    [`.c4d`, `application/vnd.clonk.c4group`],
    [`.c4g`, `application/vnd.clonk.c4group`],
    [`.csp`, `application/vnd.commonspace`],
    [`.cdbcmsg`, `application/vnd.contact.cmsg`],
    [`.cmc`, `application/vnd.cosmocaller`],
    [`.clkx`, `application/vnd.crick.clicker`],
    [`.clkk`, `application/vnd.crick.clicker.keyboard`],
    [`.clkp`, `application/vnd.crick.clicker.palette`],
    [`.clkt`, `application/vnd.crick.clicker.template`],
    [`.clkw`, `application/vnd.crick.clicker.wordbank`],
    [`.wbs`, `application/vnd.criticaltools.wbs+xml`],
    [`.pml`, `application/vnd.ctc-posml`],
    [`.ppd`, `application/vnd.cups-ppd`],
    [`.car`, `application/vnd.curl.car`],
    [`.pcurl`, `application/vnd.curl.pcurl`],
    [`.rdz`, `application/vnd.data-vision.rdz`],
    [`.fe_launch`, `application/vnd.denovo.fcselayout-link`],
    [`.dna`, `application/vnd.dna`],
    [`.mlp`, `application/vnd.dolby.mlp`],
    [`.dpg`, `application/vnd.dpgraph`],
    [`.dfac`, `application/vnd.dreamfactory`],
    [`.geo`, `application/vnd.dynageo`],
    [`.mag`, `application/vnd.ecowin.chart`],
    [`.nml`, `application/vnd.enliven`],
    [`.esf`, `application/vnd.epson.esf`],
    [`.msf`, `application/vnd.epson.msf`],
    [`.qam`, `application/vnd.epson.quickanime`],
    [`.slt`, `application/vnd.epson.salt`],
    [`.ssf`, `application/vnd.epson.ssf`],
    [`.et3`, `application/vnd.eszigno3+xml`],
    [`.es3`, `application/vnd.eszigno3+xml`],
    [`.ez2`, `application/vnd.ezpix-album`],
    [`.ez3`, `application/vnd.ezpix-package`],
    [`.fdf`, `application/vnd.fdf`],
    [`.mseed`, `application/vnd.fdsn.mseed`],
    [`.dataless`, `application/vnd.fdsn.seed`],
    [`.seed`, `application/vnd.fdsn.seed`],
    [`.gph`, `application/vnd.flographit`],
    [`.ftc`, `application/vnd.fluxtime.clip`],
    [`.fm`, `application/vnd.framemaker`],
    [`.frame`, `application/vnd.framemaker`],
    [`.maker`, `application/vnd.framemaker`],
    [`.book`, `application/vnd.framemaker`],
    [`.fnc`, `application/vnd.frogans.fnc`],
    [`.ltf`, `application/vnd.frogans.ltf`],
    [`.fsc`, `application/vnd.fsc.weblaunch`],
    [`.oas`, `application/vnd.fujitsu.oasys`],
    [`.oa2`, `application/vnd.fujitsu.oasys2`],
    [`.oa3`, `application/vnd.fujitsu.oasys3`],
    [`.fg5`, `application/vnd.fujitsu.oasysgp`],
    [`.bh2`, `application/vnd.fujitsu.oasysprs`],
    [`.ddd`, `application/vnd.fujixerox.ddd`],
    [`.xdw`, `application/vnd.fujixerox.docuworks`],
    [`.xbd`, `application/vnd.fujixerox.docuworks.binder`],
    [`.fzs`, `application/vnd.fuzzysheet`],
    [`.txd`, `application/vnd.genomatix.tuxedo`],
    [`.ggb`, `application/vnd.geogebra.file`],
    [`.ggt`, `application/vnd.geogebra.tool`],
    [`.gre`, `application/vnd.geometry-explorer`],
    [`.gex`, `application/vnd.geometry-explorer`],
    [`.gmx`, `application/vnd.gmx`],
    [`.kml`, `application/vnd.google-earth.kml+xml`],
    [`.kmz`, `application/vnd.google-earth.kmz`],
    [`.gqf`, `application/vnd.grafeq`],
    [`.gqs`, `application/vnd.grafeq`],
    [`.gac`, `application/vnd.groove-account`],
    [`.ghf`, `application/vnd.groove-help`],
    [`.gim`, `application/vnd.groove-identity-message`],
    [`.grv`, `application/vnd.groove-injector`],
    [`.gtm`, `application/vnd.groove-tool-message`],
    [`.tpl`, `application/vnd.groove-tool-template`],
    [`.vcg`, `application/vnd.groove-vcard`],
    [`.zmm`, `application/vnd.handheld-entertainment+xml`],
    [`.hbci`, `application/vnd.hbci`],
    [`.les`, `application/vnd.hhe.lesson-player`],
    [`.hpgl`, `application/vnd.hp-hpgl`],
    [`.hpid`, `application/vnd.hp-hpid`],
    [`.hps`, `application/vnd.hp-hps`],
    [`.jlt`, `application/vnd.hp-jlyt`],
    [`.pcl`, `application/vnd.hp-pcl`],
    [`.pclxl`, `application/vnd.hp-pclxl`],
    [`.sfd-hdstx`, `application/vnd.hydrostatix.sof-data`],
    [`.x3d`, `application/vnd.hzn-3d-crossword`],
    [`.mpy`, `application/vnd.ibm.minipay`],
    [`.afp`, `application/vnd.ibm.modcap`],
    [`.listafp`, `application/vnd.ibm.modcap`],
    [`.list3820`, `application/vnd.ibm.modcap`],
    [`.irm`, `application/vnd.ibm.rights-management`],
    [`.sc`, `application/vnd.ibm.secure-container`],
    [`.icm`, `application/vnd.iccprofile`],
    [`.icc`, `application/vnd.iccprofile`],
    [`.igl`, `application/vnd.igloader`],
    [`.ivp`, `application/vnd.immervision-ivp`],
    [`.ivu`, `application/vnd.immervision-ivu`],
    [`.xpw`, `application/vnd.intercon.formnet`],
    [`.xpx`, `application/vnd.intercon.formnet`],
    [`.qbo`, `application/vnd.intu.qbo`],
    [`.qfx`, `application/vnd.intu.qfx`],
    [`.rcprofile`, `application/vnd.ipunplugged.rcprofile`],
    [`.irp`, `application/vnd.irepository.package+xml`],
    [`.xpr`, `application/vnd.is-xpr`],
    [`.jam`, `application/vnd.jam`],
    [`.rms`, `application/vnd.jcp.javame.midlet-rms`],
    [`.jisp`, `application/vnd.jisp`],
    [`.joda`, `application/vnd.joost.joda-archive`],
    [`.ktz`, `application/vnd.kahootz`],
    [`.ktr`, `application/vnd.kahootz`],
    [`.karbon`, `application/vnd.kde.karbon`],
    [`.chrt`, `application/vnd.kde.kchart`],
    [`.kfo`, `application/vnd.kde.kformula`],
    [`.flw`, `application/vnd.kde.kivio`],
    [`.kon`, `application/vnd.kde.kontour`],
    [`.kpt`, `application/vnd.kde.kpresenter`],
    [`.kpr`, `application/vnd.kde.kpresenter`],
    [`.ksp`, `application/vnd.kde.kspread`],
    [`.kwd`, `application/vnd.kde.kword`],
    [`.kwt`, `application/vnd.kde.kword`],
    [`.htke`, `application/vnd.kenameaapp`],
    [`.kia`, `application/vnd.kidspiration`],
    [`.kne`, `application/vnd.kinar`],
    [`.knp`, `application/vnd.kinar`],
    [`.skp`, `application/vnd.koan`],
    [`.skd`, `application/vnd.koan`],
    [`.skt`, `application/vnd.koan`],
    [`.skm`, `application/vnd.koan`],
    [`.sse`, `application/vnd.kodak-descriptor`],
    [`.lbd`, `application/vnd.llamagraphics.life-balance.desktop`],
    [`.lbe`, `application/vnd.llamagraphics.life-balance.exchange+xml`],
    [`.123`, `application/vnd.lotus-1-2-3`],
    [`.apr`, `application/vnd.lotus-approach`],
    [`.pre`, `application/vnd.lotus-freelance`],
    [`.nsf`, `application/vnd.lotus-notes`],
    [`.org`, `application/vnd.lotus-organizer`],
    [`.scm`, `application/vnd.lotus-screencam`],
    [`.lwp`, `application/vnd.lotus-wordpro`],
    [`.portpkg`, `application/vnd.macports.portpkg`],
    [`.mcd`, `application/vnd.mcd`],
    [`.mc1`, `application/vnd.medcalcdata`],
    [`.cdkey`, `application/vnd.mediastation.cdkey`],
    [`.mwf`, `application/vnd.mfer`],
    [`.mfm`, `application/vnd.mfmp`],
    [`.flo`, `application/vnd.micrografx.flo`],
    [`.igx`, `application/vnd.micrografx.igx`],
    [`.mif`, `application/vnd.mif`],
    [`.daf`, `application/vnd.mobius.daf`],
    [`.dis`, `application/vnd.mobius.dis`],
    [`.mbk`, `application/vnd.mobius.mbk`],
    [`.mqy`, `application/vnd.mobius.mqy`],
    [`.msl`, `application/vnd.mobius.msl`],
    [`.plc`, `application/vnd.mobius.plc`],
    [`.txf`, `application/vnd.mobius.txf`],
    [`.mpn`, `application/vnd.mophun.application`],
    [`.mpc`, `application/vnd.mophun.certificate`],
    [`.xul`, `application/vnd.mozilla.xul+xml`],
    [`.cil`, `application/vnd.ms-artgalry`],
    [`.cab`, `application/vnd.ms-cab-compressed`],
    [`.xls`, `application/vnd.ms-excel`],
    [`.xlm`, `application/vnd.ms-excel`],
    [`.xla`, `application/vnd.ms-excel`],
    [`.xlc`, `application/vnd.ms-excel`],
    [`.xlt`, `application/vnd.ms-excel`],
    [`.xlw`, `application/vnd.ms-excel`],
    [`.xlam`, `application/vnd.ms-excel.addin.macroenabled.12`],
    [`.xlsb`, `application/vnd.ms-excel.sheet.binary.macroenabled.12`],
    [`.xlsm`, `application/vnd.ms-excel.sheet.macroenabled.12`],
    [`.xltm`, `application/vnd.ms-excel.template.macroenabled.12`],
    [`.eot`, `application/vnd.ms-fontobject`],
    [`.chm`, `application/vnd.ms-htmlhelp`],
    [`.ims`, `application/vnd.ms-ims`],
    [`.lrm`, `application/vnd.ms-lrm`],
    [`.cat`, `application/vnd.ms-pki.seccat`],
    [`.stl`, `application/vnd.ms-pki.stl`],
    [`.pot`, `application/vnd.ms-powerpoint`],
    [`.pps`, `application/vnd.ms-powerpoint`],
    [`.ppt`, `application/vnd.ms-powerpoint`],
    [`.ppam`, `application/vnd.ms-powerpoint.addin.macroenabled.12`],
    [`.pptm`, `application/vnd.ms-powerpoint.presentation.macroenabled.12`],
    [`.sldm`, `application/vnd.ms-powerpoint.slide.macroenabled.12`],
    [`.ppsm`, `application/vnd.ms-powerpoint.slideshow.macroenabled.12`],
    [`.potm`, `application/vnd.ms-powerpoint.template.macroenabled.12`],
    [`.mpp`, `application/vnd.ms-project`],
    [`.mpt`, `application/vnd.ms-project`],
    [`.docm`, `application/vnd.ms-word.document.macroenabled.12`],
    [`.dotm`, `application/vnd.ms-word.template.macroenabled.12`],
    [`.wdb`, `application/vnd.ms-works`],
    [`.wcm`, `application/vnd.ms-works`],
    [`.wks`, `application/vnd.ms-works`],
    [`.wps`, `application/vnd.ms-works`],
    [`.wpl`, `application/vnd.ms-wpl`],
    [`.xps`, `application/vnd.ms-xpsdocument`],
    [`.mseq`, `application/vnd.mseq`],
    [`.mus`, `application/vnd.musician`],
    [`.msty`, `application/vnd.muvee.style`],
    [`.nlu`, `application/vnd.neurolanguage.nlu`],
    [`.nnd`, `application/vnd.noblenet-directory`],
    [`.nns`, `application/vnd.noblenet-sealer`],
    [`.nnw`, `application/vnd.noblenet-web`],
    [`.ngdat`, `application/vnd.nokia.n-gage.data`],
    [`.n-gage`, `application/vnd.nokia.n-gage.symbian.install`],
    [`.rpst`, `application/vnd.nokia.radio-preset`],
    [`.rpss`, `application/vnd.nokia.radio-presets`],
    [`.edm`, `application/vnd.novadigm.edm`],
    [`.edx`, `application/vnd.novadigm.edx`],
    [`.ext`, `application/vnd.novadigm.ext`],
    [`.odc`, `application/vnd.oasis.opendocument.chart`],
    [`.otc`, `application/vnd.oasis.opendocument.chart-template`],
    [`.odb`, `application/vnd.oasis.opendocument.database`],
    [`.odf`, `application/vnd.oasis.opendocument.formula`],
    [`.odft`, `application/vnd.oasis.opendocument.formula-template`],
    [`.odg`, `application/vnd.oasis.opendocument.graphics`],
    [`.otg`, `application/vnd.oasis.opendocument.graphics-template`],
    [`.odi`, `application/vnd.oasis.opendocument.image`],
    [`.oti`, `application/vnd.oasis.opendocument.image-template`],
    [`.odp`, `application/vnd.oasis.opendocument.presentation`],
    [`.ods`, `application/vnd.oasis.opendocument.spreadsheet`],
    [`.ots`, `application/vnd.oasis.opendocument.spreadsheet-template`],
    [`.odt`, `application/vnd.oasis.opendocument.text`],
    [`.otm`, `application/vnd.oasis.opendocument.text-master`],
    [`.ott`, `application/vnd.oasis.opendocument.text-template`],
    [`.oth`, `application/vnd.oasis.opendocument.text-web`],
    [`.xo`, `application/vnd.olpc-sugar`],
    [`.dd2`, `application/vnd.oma.dd2+xml`],
    [`.oxt`, `application/vnd.openofficeorg.extension`],
    [`.pptx`, `application/vnd.openxmlformats-officedocument.presentationml.presentation`],
    [`.sldx`, `application/vnd.openxmlformats-officedocument.presentationml.slide`],
    [`.ppsx`, `application/vnd.openxmlformats-officedocument.presentationml.slideshow`],
    [`.potx`, `application/vnd.openxmlformats-officedocument.presentationml.template`],
    [`.xlsx`, `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`],
    [`.xltx`, `application/vnd.openxmlformats-officedocument.spreadsheetml.template`],
    [`.docx`, `application/vnd.openxmlformats-officedocument.wordprocessingml.document`],
    [`.dotx`, `application/vnd.openxmlformats-officedocument.wordprocessingml.template`],
    [`.dp`, `application/vnd.osgi.dp`],
    [`.oprc`, `application/vnd.palm`],
    [`.pqa`, `application/vnd.palm`],
    [`.pdb`, `application/vnd.palm`],
    [`.str`, `application/vnd.pg.format`],
    [`.ei6`, `application/vnd.pg.osasli`],
    [`.efif`, `application/vnd.picsel`],
    [`.plf`, `application/vnd.pocketlearn`],
    [`.pbd`, `application/vnd.powerbuilder6`],
    [`.box`, `application/vnd.previewsystems.box`],
    [`.mgz`, `application/vnd.proteus.magazine`],
    [`.qps`, `application/vnd.publishare-delta-tree`],
    [`.ptid`, `application/vnd.pvi.ptid1`],
    [`.qxd`, `application/vnd.quark.quarkxpress`],
    [`.qxt`, `application/vnd.quark.quarkxpress`],
    [`.qwd`, `application/vnd.quark.quarkxpress`],
    [`.qwt`, `application/vnd.quark.quarkxpress`],
    [`.qxl`, `application/vnd.quark.quarkxpress`],
    [`.qxb`, `application/vnd.quark.quarkxpress`],
    [`.mxl`, `application/vnd.recordare.musicxml`],
    [`.musicxml`, `application/vnd.recordare.musicxml+xml`],
    [`.cod`, `application/vnd.rim.cod`],
    [`.rm`, `application/vnd.rn-realmedia`],
    [`.link66`, `application/vnd.route66.link66+xml`],
    [`.see`, `application/vnd.seemail`],
    [`.sema`, `application/vnd.sema`],
    [`.semd`, `application/vnd.semd`],
    [`.semf`, `application/vnd.semf`],
    [`.ifm`, `application/vnd.shana.informed.formdata`],
    [`.itp`, `application/vnd.shana.informed.formtemplate`],
    [`.iif`, `application/vnd.shana.informed.interchange`],
    [`.ipk`, `application/vnd.shana.informed.package`],
    [`.twds`, `application/vnd.simtech-mindmapper`],
    [`.twd`, `application/vnd.simtech-mindmapper`],
    [`.mmf`, `application/vnd.smaf`],
    [`.teacher`, `application/vnd.smart.teacher`],
    [`.sdkm`, `application/vnd.solent.sdkm+xml`],
    [`.sdkd`, `application/vnd.solent.sdkm+xml`],
    [`.dxp`, `application/vnd.spotfire.dxp`],
    [`.sfs`, `application/vnd.spotfire.sfs`],
    [`.sdc`, `application/vnd.stardivision.calc`],
    [`.sda`, `application/vnd.stardivision.draw`],
    [`.sdd`, `application/vnd.stardivision.impress`],
    [`.smf`, `application/vnd.stardivision.math`],
    [`.sdw`, `application/vnd.stardivision.writer`],
    [`.vor`, `application/vnd.stardivision.writer`],
    [`.sgl`, `application/vnd.stardivision.writer-global`],
    [`.sxc`, `application/vnd.sun.xml.calc`],
    [`.stc`, `application/vnd.sun.xml.calc.template`],
    [`.sxd`, `application/vnd.sun.xml.draw`],
    [`.std`, `application/vnd.sun.xml.draw.template`],
    [`.sxi`, `application/vnd.sun.xml.impress`],
    [`.sti`, `application/vnd.sun.xml.impress.template`],
    [`.sxm`, `application/vnd.sun.xml.math`],
    [`.sxw`, `application/vnd.sun.xml.writer`],
    [`.sxg`, `application/vnd.sun.xml.writer.global`],
    [`.stw`, `application/vnd.sun.xml.writer.template`],
    [`.susp`, `application/vnd.sus-calendar`],
    [`.sus`, `application/vnd.sus-calendar`],
    [`.svd`, `application/vnd.svd`],
    [`.sis`, `application/vnd.symbian.install`],
    [`.sisx`, `application/vnd.symbian.install`],
    [`.xsm`, `application/vnd.syncml+xml`],
    [`.bdm`, `application/vnd.syncml.dm+wbxml`],
    [`.xdm`, `application/vnd.syncml.dm+xml`],
    [`.tao`, `application/vnd.tao.intent-module-archive`],
    [`.tmo`, `application/vnd.tmobile-livetv`],
    [`.tpt`, `application/vnd.trid.tpt`],
    [`.mxs`, `application/vnd.triscape.mxs`],
    [`.tra`, `application/vnd.trueapp`],
    [`.ufdl`, `application/vnd.ufdl`],
    [`.ufd`, `application/vnd.ufdl`],
    [`.utz`, `application/vnd.uiq.theme`],
    [`.umj`, `application/vnd.umajin`],
    [`.unityweb`, `application/vnd.unity`],
    [`.uoml`, `application/vnd.uoml+xml`],
    [`.vcx`, `application/vnd.vcx`],
    [`.vsw`, `application/vnd.visio`],
    [`.vss`, `application/vnd.visio`],
    [`.vst`, `application/vnd.visio`],
    [`.vsd`, `application/vnd.visio`],
    [`.vis`, `application/vnd.visionary`],
    [`.vsf`, `application/vnd.vsf`],
    [`.wbxml`, `application/vnd.wap.wbxml`],
    [`.wmlc`, `application/vnd.wap.wmlc`],
    [`.wmlsc`, `application/vnd.wap.wmlscriptc`],
    [`.wtb`, `application/vnd.webturbo`],
    [`.wpd`, `application/vnd.wordperfect`],
    [`.wqd`, `application/vnd.wqd`],
    [`.stf`, `application/vnd.wt.stf`],
    [`.xar`, `application/vnd.xara`],
    [`.xfdl`, `application/vnd.xfdl`],
    [`.hvd`, `application/vnd.yamaha.hv-dic`],
    [`.hvs`, `application/vnd.yamaha.hv-script`],
    [`.hvp`, `application/vnd.yamaha.hv-voice`],
    [`.osf`, `application/vnd.yamaha.openscoreformat`],
    [`.osfpvg`, `application/vnd.yamaha.openscoreformat.osfpvg+xml`],
    [`.saf`, `application/vnd.yamaha.smaf-audio`],
    [`.spf`, `application/vnd.yamaha.smaf-phrase`],
    [`.cmp`, `application/vnd.yellowriver-custom-menu`],
    [`.zir`, `application/vnd.zul`],
    [`.zirz`, `application/vnd.zul`],
    [`.zaz`, `application/vnd.zzazz.deck+xml`],
    [`.vxml`, `application/voicexml+xml`],
    [`.hlp`, `application/winhlp`],
    [`.wsdl`, `application/wsdl+xml`],
    [`.wspolicy`, `application/wspolicy+xml`],
    [`.abw`, `application/x-abiword`],
    [`.ace`, `application/x-ace-compressed`],
    [`.aab`, `application/x-authorware-bin`],
    [`.x32`, `application/x-authorware-bin`],
    [`.u32`, `application/x-authorware-bin`],
    [`.vox`, `application/x-authorware-bin`],
    [`.aam`, `application/x-authorware-map`],
    [`.aas`, `application/x-authorware-seg`],
    [`.bcpio`, `application/x-bcpio`],
    [`.torrent`, `application/x-bittorrent`],
    [`.bz`, `application/x-bzip`],
    [`.bz2`, `application/x-bzip2`],
    [`.boz`, `application/x-bzip2`],
    [`.vcd`, `application/x-cdlink`],
    [`.chat`, `application/x-chat`],
    [`.pgn`, `application/x-chess-pgn`],
    [`.cpio`, `application/x-cpio`],
    [`.csh`, `application/x-csh`],
    [`.deb`, `application/x-debian-package`],
    [`.udeb`, `application/x-debian-package`],
    [`.swa`, `application/x-director`],
    [`.w3d`, `application/x-director`],
    [`.fgd`, `application/x-director`],
    [`.cxt`, `application/x-director`],
    [`.cct`, `application/x-director`],
    [`.cst`, `application/x-director`],
    [`.dxr`, `application/x-director`],
    [`.dcr`, `application/x-director`],
    [`.dir`, `application/x-director`],
    [`.wad`, `application/x-doom`],
    [`.ncx`, `application/x-dtbncx+xml`],
    [`.dtb`, `application/x-dtbook+xml`],
    [`.res`, `application/x-dtbresource+xml`],
    [`.dvi`, `application/x-dvi`],
    [`.bdf`, `application/x-font-bdf`],
    [`.gsf`, `application/x-font-ghostscript`],
    [`.psf`, `application/x-font-linux-psf`],
    [`.otf`, `application/x-font-otf`],
    [`.pcf`, `application/x-font-pcf`],
    [`.snf`, `application/x-font-snf`],
    [`.ttf`, `application/x-font-ttf`],
    [`.ttc`, `application/x-font-ttf`],
    [`.woff`, `application/font-woff`],
    [`.pfa`, `application/x-font-type1`],
    [`.pfb`, `application/x-font-type1`],
    [`.pfm`, `application/x-font-type1`],
    [`.afm`, `application/x-font-type1`],
    [`.spl`, `application/x-futuresplash`],
    [`.gnumeric`, `application/x-gnumeric`],
    [`.gtar`, `application/x-gtar`],
    [`.hdf`, `application/x-hdf`],
    [`.jnlp`, `application/x-java-jnlp-file`],
    [`.latex`, `application/x-latex`],
    [`.prc`, `application/x-mobipocket-ebook`],
    [`.mobi`, `application/x-mobipocket-ebook`],
    [`.application`, `application/x-ms-application`],
    [`.wmd`, `application/x-ms-wmd`],
    [`.wmz`, `application/x-ms-wmz`],
    [`.xbap`, `application/x-ms-xbap`],
    [`.mdb`, `application/x-msaccess`],
    [`.obd`, `application/x-msbinder`],
    [`.crd`, `application/x-mscardfile`],
    [`.clp`, `application/x-msclip`],
    [`.msi`, `application/x-msdownload`],
    [`.bat`, `application/x-msdownload`],
    [`.com`, `application/x-msdownload`],
    [`.dll`, `application/x-msdownload`],
    [`.exe`, `application/x-msdownload`],
    [`.mvb`, `application/x-msmediaview`],
    [`.m13`, `application/x-msmediaview`],
    [`.m14`, `application/x-msmediaview`],
    [`.wmf`, `application/x-msmetafile`],
    [`.mny`, `application/x-msmoney`],
    [`.pub`, `application/x-mspublisher`],
    [`.scd`, `application/x-msschedule`],
    [`.trm`, `application/x-msterminal`],
    [`.wri`, `application/x-mswrite`],
    [`.nc`, `application/x-netcdf`],
    [`.cdf`, `application/x-netcdf`],
    [`.p12`, `application/x-pkcs12`],
    [`.pfx`, `application/x-pkcs12`],
    [`.p7b`, `application/x-pkcs7-certificates`],
    [`.spc`, `application/x-pkcs7-certificates`],
    [`.p7r`, `application/x-pkcs7-certreqresp`],
    [`.rar`, `application/x-rar-compressed`],
    [`.sh`, `application/x-sh`],
    [`.shar`, `application/x-shar`],
    [`.swf`, `application/x-shockwave-flash`],
    [`.xap`, `application/x-silverlight-app`],
    [`.sit`, `application/x-stuffit`],
    [`.sitx`, `application/x-stuffitx`],
    [`.sv4cpio`, `application/x-sv4cpio`],
    [`.sv4crc`, `application/x-sv4crc`],
    [`.tar`, `application/x-tar`],
    [`.tcl`, `application/x-tcl`],
    [`.tex`, `application/x-tex`],
    [`.tfm`, `application/x-tex-tfm`],
    [`.texinfo`, `application/x-texinfo`],
    [`.texi`, `application/x-texinfo`],
    [`.ustar`, `application/x-ustar`],
    [`.src`, `application/x-wais-source`],
    [`.der`, `application/x-x509-ca-cert`],
    [`.crt`, `application/x-x509-ca-cert`],
    [`.fig`, `application/x-xfig`],
    [`.xpi`, `application/x-xpinstall`],
    [`.xenc`, `application/xenc+xml`],
    [`.xhtml`, `application/xhtml+xml`],
    [`.xht`, `application/xhtml+xml`],
    [`.xsl`, `application/xml`],
    [`.xml`, `application/xml`],
    [`.dtd`, `application/xml-dtd`],
    [`.xop`, `application/xop+xml`],
    [`.xslt`, `application/xslt+xml`],
    [`.xspf`, `application/xspf+xml`],
    [`.xvm`, `application/xv+xml`],
    [`.xvml`, `application/xv+xml`],
    [`.xhvml`, `application/xv+xml`],
    [`.mxml`, `application/xv+xml`],
    [`.zip`, `application/zip`],
    [`.adp`, `audio/adpcm`],
    [`.au`, `audio/basic`],
    [`.snd`, `audio/basic`],
    [`.mid`, `audio/midi`],
    [`.midi`, `audio/midi`],
    [`.kar`, `audio/midi`],
    [`.rmi`, `audio/midi`],
    [`.mp4a`, `audio/mp4`],
    [`.m4a`, `audio/mp4a-latm`],
    [`.m4p`, `audio/mp4a-latm`],
    [`.m3a`, `audio/mpeg`],
    [`.m2a`, `audio/mpeg`],
    [`.mp3`, `audio/mpeg`],
    [`.mp2a`, `audio/mpeg`],
    [`.mp2`, `audio/mpeg`],
    [`.mpga`, `audio/mpeg`],
    [`.spx`, `audio/ogg`],
    [`.ogg`, `audio/ogg`],
    [`.oga`, `audio/ogg`],
    [`.eol`, `audio/vnd.digital-winds`],
    [`.dts`, `audio/vnd.dts`],
    [`.dtshd`, `audio/vnd.dts.hd`],
    [`.lvp`, `audio/vnd.lucent.voice`],
    [`.pya`, `audio/vnd.ms-playready.media.pya`],
    [`.ecelp4800`, `audio/vnd.nuera.ecelp4800`],
    [`.ecelp7470`, `audio/vnd.nuera.ecelp7470`],
    [`.ecelp9600`, `audio/vnd.nuera.ecelp9600`],
    [`.aac`, `audio/x-aac`],
    [`.aif`, `audio/x-aiff`],
    [`.aiff`, `audio/x-aiff`],
    [`.aif`, `audio/x-aiff`],
    [`.m3u`, `audio/x-mpegurl`],
    [`.wax`, `audio/x-ms-wax`],
    [`.wma`, `audio/x-ms-wma`],
    [`.ram`, `audio/x-pn-realaudio`],
    [`.ra`, `audio/x-pn-realaudio`],
    [`.rmp`, `audio/x-pn-realaudio-plugin`],
    [`.wav`, `audio/x-wav`],
    [`.cdx`, `chemical/x-cdx`],
    [`.cif`, `chemical/x-cif`],
    [`.cmdf`, `chemical/x-cmdf`],
    [`.cml`, `chemical/x-cml`],
    [`.csml`, `chemical/x-csml`],
    [`.xyz`, `chemical/x-xyz`],
    [`.bmp`, `image/bmp`],
    [`.cgm`, `image/cgm`],
    [`.g3`, `image/g3fax`],
    [`.gif`, `image/gif`],
    [`.ief`, `image/ief`],
    [`.jp2`, `image/jp2`],
    [`.jpeg`, `image/jpeg`],
    [`.jpg`, `image/jpeg`],
    [`.jpe`, `image/jpeg`],
    [`.pict`, `image/pict`],
    [`.pic`, `image/pict`],
    [`.pct`, `image/pict`],
    [`.png`, `image/png`],
    [`.btif`, `image/prs.btif`],
    [`.svg`, `image/svg+xml`],
    [`.svgz`, `image/svg+xml`],
    [`.tiff`, `image/tiff`],
    [`.tif`, `image/tiff`],
    [`.psd`, `image/vnd.adobe.photoshop`],
    [`.djvu`, `image/vnd.djvu`],
    [`.djv`, `image/vnd.djvu`],
    [`.dwg`, `image/vnd.dwg`],
    [`.dxf`, `image/vnd.dxf`],
    [`.fbs`, `image/vnd.fastbidsheet`],
    [`.fpx`, `image/vnd.fpx`],
    [`.fst`, `image/vnd.fst`],
    [`.mmr`, `image/vnd.fujixerox.edmics-mmr`],
    [`.rlc`, `image/vnd.fujixerox.edmics-rlc`],
    [`.mdi`, `image/vnd.ms-modi`],
    [`.npx`, `image/vnd.net-fpx`],
    [`.wbmp`, `image/vnd.wap.wbmp`],
    [`.xif`, `image/vnd.xiff`],
    [`.ras`, `image/x-cmu-raster`],
    [`.cmx`, `image/x-cmx`],
    [`.fh`, `image/x-freehand`],
    [`.fhc`, `image/x-freehand`],
    [`.fh4`, `image/x-freehand`],
    [`.fh5`, `image/x-freehand`],
    [`.fh7`, `image/x-freehand`],
    [`.ico`, `image/x-icon`],
    [`.pntg`, `image/x-macpaint`],
    [`.pnt`, `image/x-macpaint`],
    [`.mac`, `image/x-macpaint`],
    [`.pcx`, `image/x-pcx`],
    [`.pic`, `image/x-pict`],
    [`.pct`, `image/x-pict`],
    [`.pnm`, `image/x-portable-anymap`],
    [`.pbm`, `image/x-portable-bitmap`],
    [`.pgm`, `image/x-portable-graymap`],
    [`.ppm`, `image/x-portable-pixmap`],
    [`.qtif`, `image/x-quicktime`],
    [`.qti`, `image/x-quicktime`],
    [`.rgb`, `image/x-rgb`],
    [`.xbm`, `image/x-xbitmap`],
    [`.xpm`, `image/x-xpixmap`],
    [`.xwd`, `image/x-xwindowdump`],
    [`.eml`, `message/rfc822`],
    [`.mime`, `message/rfc822`],
    [`.igs`, `model/iges`],
    [`.iges`, `model/iges`],
    [`.msh`, `model/mesh`],
    [`.mesh`, `model/mesh`],
    [`.silo`, `model/mesh`],
    [`.dwf`, `model/vnd.dwf`],
    [`.gdl`, `model/vnd.gdl`],
    [`.gtw`, `model/vnd.gtw`],
    [`.mts`, `model/vnd.mts`],
    [`.vtu`, `model/vnd.vtu`],
    [`.wrl`, `model/vrml`],
    [`.vrml`, `model/vrml`],
    [`.ics`, `text/calendar`],
    [`.ifb`, `text/calendar`],
    [`.css`, `text/css`],
    [`.csv`, `text/csv`],
    [`.html`, `text/html`],
    [`.htm`, `text/html`],
    [`.txt`, `text/plain`],
    [`.text`, `text/plain`],
    [`.conf`, `text/plain`],
    [`.def`, `text/plain`],
    [`.list`, `text/plain`],
    [`.log`, `text/plain`],
    [`.in`, `text/plain`],
    [`.dsc`, `text/prs.lines.tag`],
    [`.rtx`, `text/richtext`],
    [`.sgml`, `text/sgml`],
    [`.sgm`, `text/sgml`],
    [`.tsv`, `text/tab-separated-values`],
    [`.t`, `text/troff`],
    [`.tr`, `text/troff`],
    [`.roff`, `text/troff`],
    [`.man`, `text/troff`],
    [`.me`, `text/troff`],
    [`.ms`, `text/troff`],
    [`.uri`, `text/uri-list`],
    [`.uris`, `text/uri-list`],
    [`.urls`, `text/uri-list`],
    [`.curl`, `text/vnd.curl`],
    [`.dcurl`, `text/vnd.curl.dcurl`],
    [`.scurl`, `text/vnd.curl.scurl`],
    [`.mcurl`, `text/vnd.curl.mcurl`],
    [`.fly`, `text/vnd.fly`],
    [`.flx`, `text/vnd.fmi.flexstor`],
    [`.gv`, `text/vnd.graphviz`],
    [`.3dml`, `text/vnd.in3d.3dml`],
    [`.spot`, `text/vnd.in3d.spot`],
    [`.jad`, `text/vnd.sun.j2me.app-descriptor`],
    [`.wml`, `text/vnd.wap.wml`],
    [`.wmls`, `text/vnd.wap.wmlscript`],
    [`.s`, `text/x-asm`],
    [`.asm`, `text/x-asm`],
    [`.c`, `text/x-c`],
    [`.cc`, `text/x-c`],
    [`.cxx`, `text/x-c`],
    [`.cpp`, `text/x-c`],
    [`.h`, `text/x-c`],
    [`.hh`, `text/x-c`],
    [`.dic`, `text/x-c`],
    [`.f`, `text/x-fortran`],
    [`.for`, `text/x-fortran`],
    [`.f77`, `text/x-fortran`],
    [`.f90`, `text/x-fortran`],
    [`.p`, `text/x-pascal`],
    [`.pas`, `text/x-pascal`],
    [`.java`, `text/x-java-source`],
    [`.etx`, `text/x-setext`],
    [`.uu`, `text/x-uuencode`],
    [`.vcs`, `text/x-vcalendar`],
    [`.vcf`, `text/x-vcard`],
    [`.3gp`, `video/3gpp`],
    [`.3g2`, `video/3gpp2`],
    [`.h261`, `video/h261`],
    [`.h263`, `video/h263`],
    [`.h264`, `video/h264`],
    [`.jpgv`, `video/jpeg`],
    [`.jpm`, `video/jpm`],
    [`.jpgm`, `video/jpm`],
    [`.mj2`, `video/mj2`],
    [`.mjp2`, `video/mj2`],
    [`.mp4`, `video/mp4`],
    [`.mp4v`, `video/mp4`],
    [`.mpg4`, `video/mp4`],
    [`.m4v`, `video/mp4`],
    [`.mkv`, `video/x-matroska`],
    [`.mk3d`, `video/x-matroska`],
    [`.mka`, `video/x-matroska`],
    [`.mks`, `video/x-matroska`],
    [`.webm`, `video/webm`],
    [`.mpeg`, `video/mpeg`],
    [`.mpg`, `video/mpeg`],
    [`.mpe`, `video/mpeg`],
    [`.m1v`, `video/mpeg`],
    [`.m2v`, `video/mpeg`],
    [`.ogv`, `video/ogg`],
    [`.qt`, `video/quicktime`],
    [`.mov`, `video/quicktime`],
    [`.fvt`, `video/vnd.fvt`],
    [`.mxu`, `video/vnd.mpegurl`],
    [`.m4u`, `video/vnd.mpegurl`],
    [`.pyv`, `video/vnd.ms-playready.media.pyv`],
    [`.viv`, `video/vnd.vivo`],
    [`.dv`, `video/x-dv`],
    [`.dif`, `video/x-dv`],
    [`.f4v`, `video/x-f4v`],
    [`.fli`, `video/x-fli`],
    [`.flv`, `video/x-flv`],
    [`.m4v`, `video/x-m4v`],
    [`.asf`, `video/x-ms-asf`],
    [`.asx`, `video/x-ms-asf`],
    [`.wm`, `video/x-ms-wm`],
    [`.wmv`, `video/x-ms-wmv`],
    [`.wmx`, `video/x-ms-wmx`],
    [`.wvx`, `video/x-ms-wvx`],
    [`.avi`, `video/x-msvideo`],
    [`.movie`, `video/x-sgi-movie`],
    [`.ice`, `x-conference/x-cooltalk`],
    [`.indd`, `application/x-indesign`],
    [`.dat`, `application/octet-stream`],
    [`.gz`, `application/x-gzip`],
    [`.tgz`, `application/x-tar`],
    [`.tar`, `application/x-tar`],
    [`.epub`, `application/epub+zip`],
    [`.mobi`, `application/x-mobipocket-ebook`],
    [`README`, `text/plain`],
    [`LICENSE`, `text/plain`],
    [`COPYING`, `text/plain`],
    [`TODO`, `text/plain`],
    [`ABOUT`, `text/plain`],
    [`AUTHORS`, `text/plain`],
    [`CONTRIBUTORS`, `text/plain`],
    [`manifest`, `text/cache-manifest`],
    [`.manifest`, `text/cache-manifest`],
    [`.mf`, `text/cache-manifest`],
    [`.appcache`, `text/cache-manifest`]
  ])
function a(e) {
  let t = (`` + e).trim().toLowerCase(),
    n = t.lastIndexOf(`.`),
    r = ~n ? t.substring(++n) : t
  return i.get(`.${r}`) || i.get(r)
}
var o = (e) => {
    let t = []
    return (
      i.forEach((n, r) => {
        n === e && t.push(r.startsWith(`.`) ? r.slice(1) : r)
      }),
      t
    )
  },
  s = (e) => typeof e == `function`,
  c = typeof window < `u`,
  l = (e) => {
    let t = document.cookie.split(`; `)
    for (let n = 0; n < t.length; n++) {
      let r = t[n].split(`=`)
      if (r[0] === e) return decodeURIComponent(r[1])
    }
    return ``
  },
  u = async (e) => {
    if (typeof e == `string`) return e
    if (e instanceof Blob) return URL.createObjectURL(e)
    if (e instanceof ArrayBuffer) return URL.createObjectURL(new Blob([e]))
    if (e instanceof Response) {
      let t = await e.blob()
      return URL.createObjectURL(t)
    }
    return e
  },
  d = (e) => {
    if (typeof window < `u`) {
      let t = {},
        n = e || window.location.href
      return (
        n.split(`?`)[1] &&
          n
            .split(`?`)[1]
            .split(`&`)
            .forEach((e) => {
              let [n, r] = e.split(`=`)
              n && r && (t[n] = decodeURIComponent(r))
            }),
        t
      )
    }
    return {}
  },
  f = (e) => {
    if (typeof window < `u`) {
      let t = {},
        n = e || window.location.href
      return (
        n.split(`?`)[1] &&
          n
            .split(`?`)[1]
            .split(`&`)
            .forEach((e) => {
              let [n, r] = e.split(`=`)
              n && r && (t[n] = decodeURIComponent(r))
            }),
        t
      )
    }
    return {}
  },
  p = 12e4,
  m = `__ranuts_bridge__`,
  h = `default`,
  g = new (class {
    bridges = new Set()
    attachedWindow = null
    handleMessage = (e) => {
      for (let t of Array.from(this.bridges)) t.receive(e)
    }
    add(e) {
      ;(this.bridges.add(e),
        typeof window < `u` &&
          this.attachedWindow !== window &&
          (window.addEventListener(`message`, this.handleMessage), (this.attachedWindow = window)))
    }
    remove(e) {
      ;(this.bridges.delete(e),
        this.bridges.size === 0 &&
          this.attachedWindow &&
          (this.attachedWindow.removeEventListener(`message`, this.handleMessage),
          (this.attachedWindow = null)))
    }
  })(),
  _ = class {
    targetWindow
    targetOrigin
    messageHandlers
    pendingRequests
    channel
    senderId
    available
    constructor(e, n = `*`, r = h) {
      ;((this.targetOrigin = n),
        (this.channel = r),
        (this.senderId = t(12)),
        (this.messageHandlers = new Map()),
        (this.pendingRequests = new Map()),
        (this.available = typeof window < `u`),
        this.available
          ? ((this.targetWindow = e ?? window), g.add(this))
          : (this.targetWindow = void 0))
    }
    post(e, t) {
      let n = { ...t, __bridge: m, channel: this.channel, senderId: this.senderId }
      e.postMessage(n, this.targetOrigin)
    }
    receive = (e) => {
      if (
        !this.available ||
        (this.targetOrigin !== `*` && e.origin !== this.targetOrigin) ||
        (e.source && e.source !== this.targetWindow)
      )
        return
      let t = e.data
      if (
        !t ||
        typeof t != `object` ||
        t.__bridge !== `__ranuts_bridge__` ||
        (t.channel ?? `default`) !== this.channel
      )
        return
      let { type: n, payload: r, id: i, isResponse: a, isError: o, senderId: c } = t
      if (a && i) {
        let e = this.pendingRequests.get(i)
        e &&
          (o ? e.reject(Error(typeof r == `string` ? r : `Bridge request failed`)) : e.resolve(r),
          this.pendingRequests.delete(i))
        return
      }
      if ((c && c === this.senderId) || typeof n != `string` || !this.messageHandlers.has(n)) return
      let l = this.messageHandlers.get(n)
      if (s(l)) {
        let t = e.source ?? this.targetWindow
        Promise.resolve(l(r))
          .then((e) => {
            i && this.post(t, { type: n, payload: e, id: i, isResponse: !0 })
          })
          .catch((e) => {
            i &&
              this.post(t, {
                type: n,
                payload: e instanceof Error ? e.message : String(e),
                id: i,
                isResponse: !0,
                isError: !0
              })
          })
      }
    }
    on = (e, t) => {
      this.messageHandlers.set(e, t)
    }
    off = (e) => {
      this.messageHandlers.delete(e)
    }
    send = async (e, n) => {
      if (!this.available)
        return Promise.reject(
          Error(`PostMessageBridge is unavailable outside a browser environment`)
        )
      let r = t(10)
      return new Promise((t, i) => {
        let a = setTimeout(() => {
            this.pendingRequests.has(r) &&
              (this.pendingRequests.delete(r), i(Error(`Request timeout`)))
          }, p),
          o = (e) => {
            ;(clearTimeout(a), i(e))
          }
        this.pendingRequests.set(r, {
          resolve: (e) => {
            ;(clearTimeout(a), t(e))
          },
          reject: o
        })
        try {
          this.post(this.targetWindow, { type: e, payload: n, id: r })
        } catch (e) {
          ;(this.pendingRequests.delete(r),
            o(e instanceof Error ? e : Error(`Failed to post message`)))
        }
      })
    }
    broadcast = (e) => {
      if (this.available)
        try {
          this.post(this.targetWindow, { type: e.type, payload: e.payload })
        } catch {}
    }
    destroy = () => {
      ;(g.remove(this),
        this.messageHandlers.clear(),
        this.pendingRequests.forEach((e) => {
          e.reject(Error(`Bridge destroyed`))
        }),
        this.pendingRequests.clear())
    }
  }
;(class e {
  static instance
  bridges = new Map()
  constructor() {}
  static getInstance() {
    return ((e.instance ||= new e()), e.instance)
  }
  connectClient = ({ id: e, targetOrigin: n, targetWindow: r, channel: i }) => {
    let a = new _(r, n, i)
    if (((e ||= t(10)), this.bridges.has(e))) throw Error(`Bridge ${e} already exists`)
    return (this.bridges.set(e, a), { bridge: a, id: e })
  }
  getClient = (e) => this.bridges.get(e)
  removeClient = (e) => {
    let t = this.bridges.get(e)
    t && (t.destroy(), this.bridges.delete(e))
  }
  removeAllClient = () => {
    ;(this.bridges.forEach((e) => {
      e.destroy()
    }),
      this.bridges.clear())
  }
  broadcast = (e) => {
    this.bridges.forEach((t) => {
      t.broadcast(e)
    })
  }
  sendTo = (e, t, n) => {
    let r = this.getClient(e)
    return r ? r.send(t, n) : Promise.reject(Error(`Bridge ${e} not found`))
  }
}).getInstance()
var ee = {
  init: (e) => {
    let t = new Map(Object.entries(e).filter((e) => s(e[1]))),
      n = async (e) => {
        let n = e.data
        if (!n || typeof n != `object` || n.__bridge !== `__ranuts_bridge__`) return
        let { type: r, payload: i, id: a } = n,
          o = n.channel ?? `default`
        if (typeof r != `string` || !t.has(r)) return
        let s = t.get(r)
        if (!s) return
        let c = (t) => {
          a &&
            e.source?.postMessage(
              { __bridge: `__ranuts_bridge__`, channel: o, type: r, id: a, isResponse: !0, ...t },
              { targetOrigin: e.origin }
            )
        }
        try {
          c({ payload: await s(i) })
        } catch (e) {
          c({ payload: e instanceof Error ? e.message : String(e), isError: !0 })
        }
      }
    return (
      window.removeEventListener(`message`, n),
      window.addEventListener(`message`, n),
      {
        destroy: () => {
          window.removeEventListener(`message`, n)
        }
      }
    )
  }
}
function te(e) {
  return Object.prototype.toString.call(e)
}
function ne(e, t, n = new Map()) {
  if (e === t) return !0
  if (e == null || t == null) return e === t
  if (e != e && t != t) return !0
  let r = typeof e
  if (r !== typeof t) return !1
  if (r !== `object`) return e === t
  let i = te(e)
  if (i !== te(t)) return !1
  if (n.has(e)) return n.get(e) === t
  if ((n.set(e, t), i === `[object Array]`)) {
    if (e.length !== t.length) return !1
    for (let r = 0; r < e.length; r++) if (!ne(e[r], t[r], n)) return !1
    return !0
  }
  if (i === `[object Date]`) return +e == +t
  if (i === `[object RegExp]`) return e.toString() === t.toString()
  if (i === `[object Map]`) {
    if (e.size !== t.size) return !1
    let r = !0
    return (
      e.forEach((e, i) => {
        r && ((t.has(i) && ne(e, t.get(i), n)) || (r = !1))
      }),
      r
    )
  }
  if (i === `[object Set]`) {
    if (e.size !== t.size) return !1
    let r = Array.from(e),
      i = Array.from(t)
    return r.every((e) => i.some((t) => ne(e, t, n)))
  }
  let a = Object.keys(e),
    o = Object.keys(t)
  if (a.length !== o.length) return !1
  for (let r of a) if (!Object.prototype.hasOwnProperty.call(t, r) || !ne(e[r], t[r], n)) return !1
  return !0
}
var v = (e, t = new WeakMap()) => {
    if (typeof e != `object` || !e) return e
    if (t.has(e)) return t.get(e)
    if (e instanceof Date) return new Date(e.getTime())
    if (e instanceof RegExp) return new RegExp(e.source, e.flags)
    if (Array.isArray(e)) {
      let n = []
      t.set(e, n)
      for (let r = 0; r < e.length; r++) n[r] = v(e[r], t)
      return n
    }
    if (e instanceof Map) {
      let n = new Map()
      return (
        t.set(e, n),
        e.forEach((e, r) => {
          n.set(typeof r == `object` && r ? v(r, t) : r, v(e, t))
        }),
        n
      )
    }
    if (e instanceof Set) {
      let n = new Set()
      return (
        t.set(e, n),
        e.forEach((e) => {
          n.add(v(e, t))
        }),
        n
      )
    }
    if (typeof e == `object` && e.constructor === Object) {
      let n = {}
      return (
        t.set(e, n),
        [...Object.getOwnPropertyNames(e), ...Object.getOwnPropertySymbols(e)].forEach((r) => {
          n[r] = v(e[r], t)
        }),
        n
      )
    }
    try {
      let n = new (Object.getPrototypeOf(e).constructor)()
      t.set(e, n)
      for (let r in e) Object.prototype.hasOwnProperty.call(e, r) && (n[r] = v(e[r], t))
      return n
    } catch {
      return (
        console.warn(
          `Unable to deeply clone object of type ${Object.prototype.toString.call(e)}. Fallback to shallow copy.`
        ),
        { ...e }
      )
    }
  },
  re = new e(),
  ie = (e, t) => {
    let n = { value: e, compare: v(e), subscribers: re, comparator: t?.equals },
      { subscriber: r } = t || {},
      i = (e) => {
        ne(n.compare, e) || ((n.value = e), (n.compare = v(e)), r && n.subscribers.call(r))
      }
    return [
      () => n.value,
      (e) => {
        let { comparator: t } = n
        if (t instanceof Function) return !t(n.value, e) && i(e)
        t === void 0 ? n.value !== e && i(e) : t || i(e)
      }
    ]
  },
  y = [
    1116352408, 1899447441, 3049323471, 3921009573, 961987163, 1508970993, 2453635748, 2870763221,
    3624381080, 310598401, 607225278, 1426881987, 1925078388, 2162078206, 2614888103, 3248222580,
    3835390401, 4022224774, 264347078, 604807628, 770255983, 1249150122, 1555081692, 1996064986,
    2554220882, 2821834349, 2952996808, 3210313671, 3336571891, 3584528711, 113926993, 338241895,
    666307205, 773529912, 1294757372, 1396182291, 1695183700, 1986661051, 2177026350, 2456956037,
    2730485921, 2820302411, 3259730800, 3345764771, 3516065817, 3600352804, 4094571909, 275423344,
    430227734, 506948616, 659060556, 883997877, 958139571, 1322822218, 1537002063, 1747873779,
    1955562222, 2024104815, 2227730452, 2361852424, 2428436474, 2756734187, 3204031479, 3329325298
  ],
  b = class {
    highOrder
    lowOrder
    constructor(e, t) {
      ;((this.highOrder = e), (this.lowOrder = t))
    }
  }
;(new b(y[0], 3609767458),
  new b(y[1], 602891725),
  new b(y[2], 3964484399),
  new b(y[3], 2173295548),
  new b(y[4], 4081628472),
  new b(y[5], 3053834265),
  new b(y[6], 2937671579),
  new b(y[7], 3664609560),
  new b(y[8], 2734883394),
  new b(y[9], 1164996542),
  new b(y[10], 1323610764),
  new b(y[11], 3590304994),
  new b(y[12], 4068182383),
  new b(y[13], 991336113),
  new b(y[14], 633803317),
  new b(y[15], 3479774868),
  new b(y[16], 2666613458),
  new b(y[17], 944711139),
  new b(y[18], 2341262773),
  new b(y[19], 2007800933),
  new b(y[20], 1495990901),
  new b(y[21], 1856431235),
  new b(y[22], 3175218132),
  new b(y[23], 2198950837),
  new b(y[24], 3999719339),
  new b(y[25], 766784016),
  new b(y[26], 2566594879),
  new b(y[27], 3203337956),
  new b(y[28], 1034457026),
  new b(y[29], 2466948901),
  new b(y[30], 3758326383),
  new b(y[31], 168717936),
  new b(y[32], 1188179964),
  new b(y[33], 1546045734),
  new b(y[34], 1522805485),
  new b(y[35], 2643833823),
  new b(y[36], 2343527390),
  new b(y[37], 1014477480),
  new b(y[38], 1206759142),
  new b(y[39], 344077627),
  new b(y[40], 1290863460),
  new b(y[41], 3158454273),
  new b(y[42], 3505952657),
  new b(y[43], 106217008),
  new b(y[44], 3606008344),
  new b(y[45], 1432725776),
  new b(y[46], 1467031594),
  new b(y[47], 851169720),
  new b(y[48], 3100823752),
  new b(y[49], 1363258195),
  new b(y[50], 3750685593),
  new b(y[51], 3785050280),
  new b(y[52], 3318307427),
  new b(y[53], 3812723403),
  new b(y[54], 2003034995),
  new b(y[55], 3602036899),
  new b(y[56], 1575990012),
  new b(y[57], 1125592928),
  new b(y[58], 2716904306),
  new b(y[59], 442776044),
  new b(y[60], 593698344),
  new b(y[61], 3733110249),
  new b(y[62], 2999351573),
  new b(y[63], 3815920427),
  new b(3391569614, 3928383900),
  new b(3515267271, 566280711),
  new b(3940187606, 3454069534),
  new b(4118630271, 4000239992),
  new b(116418474, 1914138554),
  new b(174292421, 2731055270),
  new b(289380356, 3203993006),
  new b(460393269, 320620315),
  new b(685471733, 587496836),
  new b(852142971, 1086792851),
  new b(1017036298, 365543100),
  new b(1126000580, 2618297676),
  new b(1288033470, 3409855158),
  new b(1501505948, 4234509866),
  new b(1607167915, 987167468),
  new b(1816402316, 1246189591),
  new b(0, 1),
  new b(0, 32898),
  new b(2147483648, 32906),
  new b(2147483648, 2147516416),
  new b(0, 32907),
  new b(0, 2147483649),
  new b(2147483648, 2147516545),
  new b(2147483648, 32777),
  new b(0, 138),
  new b(0, 136),
  new b(0, 2147516425),
  new b(0, 2147483658),
  new b(0, 2147516555),
  new b(2147483648, 139),
  new b(2147483648, 32905),
  new b(2147483648, 32771),
  new b(2147483648, 32770),
  new b(2147483648, 128),
  new b(0, 32778),
  new b(2147483648, 2147483658),
  new b(2147483648, 2147516545),
  new b(2147483648, 32896),
  new b(0, 2147483649),
  new b(2147483648, 2147516424))
var ae = (e, t) => {
    c && localStorage.setItem(e, t)
  },
  oe = (e) => (c && localStorage.getItem(e)) || ``,
  se = /["'&<>]/
function ce(e) {
  let t = `` + e,
    n = se.exec(t)
  if (!n) return t
  let r,
    i = ``,
    a = 0,
    o = 0
  for (a = n.index; a < t.length; a++) {
    switch (t.charCodeAt(a)) {
      case 34:
        r = `&quot;`
        break
      case 38:
        r = `&amp;`
        break
      case 39:
        r = `&#39;`
        break
      case 60:
        r = `&lt;`
        break
      case 62:
        r = `&gt;`
        break
      default:
        continue
    }
    ;(o !== a && (i += t.substring(o, a)), (o = a + 1), (i += r))
  }
  return o === a ? i : i + t.substring(o, a)
}
function le(e, t = 300) {
  let n = 0,
    r = null
  return function (...i) {
    let a = Date.now()
    a - n >= t
      ? (r != null && (clearTimeout(r), (r = null)), (n = a), e.apply(this, i))
      : (r ??= window.setTimeout(
          () => {
            ;((n = Date.now()), e.apply(this, i), (r = null))
          },
          t - (a - n)
        ))
  }
}
var ue = new Map([
  [100, `Continue`],
  [101, `Switching Protocols`],
  [102, `Processing`],
  [103, `Early Hints`],
  [200, `OK`],
  [201, `Created`],
  [202, `Accepted`],
  [203, `Non-Authoritative Information`],
  [204, `No Content`],
  [205, `Reset Content`],
  [206, `Partial Content`],
  [207, `Multi-Status`],
  [208, `Already Reported`],
  [226, `IM Used`],
  [300, `Multiple Choices`],
  [301, `Moved Permanently`],
  [302, `Found`],
  [303, `See Other`],
  [304, `Not Modified`],
  [305, `Use Proxy`],
  [307, `Temporary Redirect`],
  [308, `Permanent Redirect`],
  [400, `Bad Request`],
  [401, `Unauthorized`],
  [402, `Payment Required`],
  [403, `Forbidden`],
  [404, `Not Found`],
  [405, `Method Not Allowed`],
  [406, `Not Acceptable`],
  [407, `Proxy Authentication Required`],
  [408, `Request Timeout`],
  [409, `Conflict`],
  [410, `Gone`],
  [411, `Length Required`],
  [412, `Precondition Failed`],
  [413, `Payload Too Large`],
  [414, `URI Too Long`],
  [415, `Unsupported Media Type`],
  [416, `Range Not Satisfiable`],
  [417, `Expectation Failed`],
  [418, `I'm a Teapot`],
  [421, `Misdirected Request`],
  [422, `Unprocessable Entity`],
  [423, `Locked`],
  [424, `Failed Dependency`],
  [425, `Too Early`],
  [426, `Upgrade Required`],
  [428, `Precondition Required`],
  [429, `Too Many Requests`],
  [431, `Request Header Fields Too Large`],
  [451, `Unavailable For Legal Reasons`],
  [500, `Internal Server Error`],
  [501, `Not Implemented`],
  [502, `Bad Gateway`],
  [503, `Service Unavailable`],
  [504, `Gateway Timeout`],
  [505, `HTTP Version Not Supported`],
  [506, `Variant Also Negotiates`],
  [507, `Insufficient Storage`],
  [508, `Loop Detected`],
  [509, `Bandwidth Limit Exceeded`],
  [510, `Not Extended`],
  [511, `Network Authentication Required`]
])
;((function (e) {
  let t = new Map()
  for (let [n, r] of e) t.set(r.toLowerCase(), n)
  return t
})(ue),
  (function (e) {
    let t = []
    for (let [n, r] of e) t.push(n)
    return t
  })(ue))
var de = (e, t, n) => {
    let r = (e = Array.isArray(e) ? e : [e]).map((e) => {
      let n
      if (e.toLowerCase().endsWith(`.css`)) {
        let t = document.createElement(`link`)
        ;((t.type = `text/css`), (t.rel = `stylesheet`), (t.href = e), (n = t))
      } else ((n = document.createElement(`script`)), (n.type = `text/javascript`), (n.src = e))
      let r = document.getElementsByTagName(`body`)[0]
      return (
        (t || r).appendChild(n),
        new Promise((e) => {
          n.onload = () => {
            e()
          }
        })
      )
    })
    return new Promise((e) => {
      Promise.all(r).then(() => {
        ;(n && n(), e())
      })
    })
  },
  [x, fe] = ie({ fileName: ``, file: void 0, url: void 0 }),
  pe = {
    '.docx': `DOCY;v5;7372;CQCAAgAACYYCAAAPewYAABDZBgAABwUHAAAGYBoAAAT7GgAABf8aAAAUyBwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEBQAAAPEDAAAAJAAAAAABAAEBAQIBAgMBAwQBBAUBBQYBCgcBCwgBCAkBCQoBBgsBBwkEAAAApAEAAAJ8AAAAAAMAAAAAAQEBAwAAAAABAgIDAAAAAAEBAwMAAAAAAQEFAwAAAAABAAcGAAAAAgQAAAAACB4AAAAABhgAAABDAGEAbQBiAHIAaQBhACAATQBhAHQAaAAJAwAAAAABAQwGAAAAAgQAAAAADQMAAAAAAQAOBgAAAAIEoAUAAAgrAwAABAQAAABQBwAABQQAAAAEAAIABgQAAAAAAAAAAIUAAAABIgAAAGMAbwBtAHAAYQB0AGkAYgBpAGwAaQB0AHkATQBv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`,
    '.xlsx': `XLSY;v2;6160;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`,
    '.pptx': `PPTY;v1;47829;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`
  },
  S
;(function (e) {
  ;((e.ZH = `zh`), (e.EN = `en`))
})((S ||= {}))
var me
;(function (e) {
  ;((e.ZH_CN = `zh-CN`), (e.EN = `en`))
})((me ||= {}))
var he = {
    [S.ZH]: {
      webOffice: `Web Office`,
      uploadDocument: `查看/编辑文档`,
      newWord: `新建 Word`,
      newExcel: `新建 Excel`,
      newPowerPoint: `新建 PowerPoint`,
      menu: `菜单`,
      menuGuide: `菜单在右下角，悬停即可查看（点击关闭后不再提示）`,
      fileSavedSuccess: `文件保存成功：`,
      documentLoaded: `文档加载完成：`,
      failedToLoadEditor: `无法加载编辑器组件。请确保已正确安装 OnlyOffice API。`,
      unsupportedFileType: `不支持的文件类型：`,
      invalidFileObject: `无效的文件对象`,
      documentOperationFailed: `文档操作失败：`,
      agentTitle: `AI 助手`,
      agentOpenTip: `打开 AI 助手`,
      agentSettings: `设置`,
      agentRoleUser: `你`,
      agentRoleTool: `工具`,
      agentRoleError: `错误`,
      agentProviderClaude: `Claude（云端，需 API Key）`,
      agentProviderOpenAI: `OpenAI（云端，需 API Key）`,
      agentProviderGemini: `Gemini（云端，需 API Key）`,
      agentProviderLocal: `本地离线（WebLLM，需 WebGPU）`,
      agentProviderOllama: `Ollama（本地服务，需自行运行）`,
      agentOllamaModelPlaceholder: `模型名，如 llama3.2`,
      agentOllamaHint: `连接本地 Ollama（http://localhost:11434），无需 API Key，请确保已运行对应模型。`,
      agentLoadModel: `加载模型`,
      agentModelLoaded: `模型已加载，可以开始对话。`,
      agentCheckingCache: `检查模型缓存…`,
      agentModelCached: `该模型已缓存，点击「加载模型」秒开（刷新页面也不会重新下载）。`,
      agentModelFirstDownload: `首次使用需下载（{size}），之后浏览器缓存，刷新不再下载。`,
      agentNoWebGPU: `当前浏览器不支持 WebGPU，无法使用本地模式。`,
      agentLocalChatOnly: `本地模型仅用于问答/改写，不会直接编辑文档。如需 AI 直接编辑文档，`,
      agentSwitchCloud: `切换到云端 →`,
      agentReviewMode: `修订模式`,
      agentQuote: `引用选区`,
      agentQuoteTip: `把当前在文档/表格/幻灯片中选中的文字引用到输入框`,
      agentClear: `清空对话`,
      agentInputPlaceholder: `让 AI 帮你编辑文档…（Enter 发送，Shift+Enter 换行）`,
      agentSend: `发送`,
      agentStop: `停止`,
      agentNeedKey: `请先填写 API Key。`,
      agentNoSelection: `没有检测到选中的内容，请先在文档中选择文字。`,
      agentQuotePrefix: `请参考我选中的内容：`,
      agentStopped: `已停止。`,
      agentMaxSteps: `已达到最大执行步数，已停止。`,
      agentToolCallPrefix: `调用工具：`,
      agentToolErrorPrefix: `工具出错：`
    },
    [S.EN]: {
      webOffice: `Web Office`,
      uploadDocument: `View/Edit Document`,
      newWord: `New Word`,
      newExcel: `New Excel`,
      newPowerPoint: `New PowerPoint`,
      menu: `Menu`,
      menuGuide: `Menu is in the bottom right corner, hover to view (click to close, won't show again)`,
      fileSavedSuccess: `File saved successfully: `,
      documentLoaded: `Document loaded: `,
      failedToLoadEditor: `Failed to load editor component. Please ensure OnlyOffice API is properly installed.`,
      unsupportedFileType: `Unsupported file type: `,
      invalidFileObject: `Invalid file object`,
      documentOperationFailed: `Document operation failed: `,
      agentTitle: `AI Assistant`,
      agentOpenTip: `Open AI Assistant`,
      agentSettings: `Settings`,
      agentRoleUser: `You`,
      agentRoleTool: `Tool`,
      agentRoleError: `Error`,
      agentProviderClaude: `Claude (cloud, needs API Key)`,
      agentProviderOpenAI: `OpenAI (cloud, needs API Key)`,
      agentProviderGemini: `Gemini (cloud, needs API Key)`,
      agentProviderLocal: `Local offline (WebLLM, needs WebGPU)`,
      agentProviderOllama: `Ollama (local server, run it yourself)`,
      agentOllamaModelPlaceholder: `Model name, e.g. llama3.2`,
      agentOllamaHint: `Connects to local Ollama (http://localhost:11434); no API Key — make sure the model is running.`,
      agentLoadModel: `Load model`,
      agentModelLoaded: `Model loaded — you can start chatting.`,
      agentCheckingCache: `Checking model cache…`,
      agentModelCached: `This model is cached — click "Load model" for an instant start (a refresh won't re-download).`,
      agentModelFirstDownload: `First use downloads the model ({size}); it is then cached, so a refresh won't re-download.`,
      agentNoWebGPU: `This browser does not support WebGPU; local mode is unavailable.`,
      agentLocalChatOnly: `The local model only answers and rewrites — it will not edit the document directly. For AI-driven editing, `,
      agentSwitchCloud: `switch to cloud →`,
      agentReviewMode: `Review mode`,
      agentQuote: `Quote selection`,
      agentQuoteTip: `Quote the text currently selected in the document/spreadsheet/slide into the input`,
      agentClear: `Clear chat`,
      agentInputPlaceholder: `Ask AI to edit the document… (Enter to send, Shift+Enter for newline)`,
      agentSend: `Send`,
      agentStop: `Stop`,
      agentNeedKey: `Please enter an API Key first.`,
      agentNoSelection: `No selection detected — please select text in the document first.`,
      agentQuotePrefix: `Please consider my selected content:`,
      agentStopped: `Stopped.`,
      agentMaxSteps: `Reached the maximum number of steps; stopped.`,
      agentToolCallPrefix: `Tool call: `,
      agentToolErrorPrefix: `Tool error: `
    }
  },
  ge = new (class {
    currentLanguage = S.EN
    getCookie(e) {
      return l(e)
    }
    getUrlParameter(e) {
      return f()?.[e] || null
    }
    normalizeLanguage(e) {
      if (!e) return null
      let t = e.toLowerCase().split(/[-_]/)[0]
      return t === `zh` ? S.ZH : t === `en` ? S.EN : null
    }
    constructor() {
      let e = null,
        t = this.getUrlParameter(`locale`)
      if (((e = this.normalizeLanguage(t)), !e)) {
        let t = this.getCookie(`locale`)
        e = this.normalizeLanguage(t)
      }
      if (!e) {
        let t = oe(`document-lang`)
        t && (t === S.ZH || t === S.EN) && (e = t)
      }
      if (!e) {
        let t = typeof navigator < `u` && navigator.language ? navigator.language : S.EN
        e = this.normalizeLanguage(t)
      }
      this.currentLanguage = e || S.EN
    }
    getLanguage() {
      return this.currentLanguage
    }
    setLanguage(e) {
      ;(e === S.ZH || e === S.EN) &&
        ((this.currentLanguage = e),
        ae(`document-lang`, e),
        window.dispatchEvent(new CustomEvent(`languagechange`, { detail: { language: e } })))
    }
    t(e) {
      return he[this.currentLanguage][e] || he[S.EN][e] || e
    }
    getMessages() {
      return he[this.currentLanguage]
    }
    getOnlyOfficeLang() {
      return { [S.ZH]: me.ZH_CN, [S.EN]: me.EN }[this.currentLanguage] || me.EN
    }
  })(),
  C = (e) => ge.t(e),
  _e = () => ge.getLanguage(),
  ve = () => ge.getOnlyOfficeLang(),
  w = typeof document > `u`
function ye(e) {
  return typeof e == `string`
    ? e
        .replace(/&/g, `&amp;`)
        .replace(/</g, `&lt;`)
        .replace(/>/g, `&gt;`)
        .replace(/"/g, `&quot;`)
        .replace(/'/g, `&#039;`)
    : String(e)
}
function be(e) {
  return ye(e)
}
var xe = (e) => (typeof e == `string` ? !1 : `tagName` in e && `childrenList` in e),
  Se = (e, t) => {
    let n = t.trim()
    if (!n) return !1
    if (n.startsWith(`.`)) return e.classList.contains(n.slice(1))
    if (n.startsWith(`#`)) return e.getAttribute(`id`) === n.slice(1)
    if (n.startsWith(`[`) && n.endsWith(`]`)) {
      let [t, r] = n.slice(1, -1).trim().split(`=`),
        i = (t || ``).trim()
      if (!i) return !1
      if (r == null) return e.hasAttribute(i)
      let a = r.trim().replace(/^['"]|['"]$/g, ``)
      return e.getAttribute(i) === a
    }
    return e.tagName === n.toLowerCase()
  },
  Ce = (e, t, n) => {
    for (let r of e) xe(r) && (Se(r, t) && n.push(r), Ce(r.childrenList, t, n))
  },
  we = class {
    childrenList = []
    appendChild(e) {
      return (this.childrenList.push(e), e)
    }
    serialize() {
      return this.childrenList.map((e) => (typeof e == `string` ? ye(e) : e.serialize())).join(``)
    }
    querySelector(e) {
      let t = this.querySelectorAll(e)
      return t.length > 0 ? t[0] : null
    }
    querySelectorAll(e) {
      let t = []
      return (Ce(this.childrenList, e, t), t)
    }
  },
  Te = class {
    tagName
    attributes = new Map()
    inlineStyles = new Map()
    childrenList = []
    shadowRoot = null
    textContent = null
    content
    eventListeners = new Map()
    style = {
      setProperty: (e, t) => {
        let n = e.startsWith(`--`) ? e : e.replace(/([A-Z])/g, `-$1`).toLowerCase()
        this.inlineStyles.set(n, t)
      },
      removeProperty: (e) => this.inlineStyles.delete(e)
    }
    classList = {
      add: (...e) => {
        let t = this.attributes.get(`class`) || ``,
          n = new Set([...t.split(` `).filter(Boolean), ...e])
        this.attributes.set(`class`, Array.from(n).join(` `))
      },
      remove: (...e) => {
        let t = (this.attributes.get(`class`) || ``).split(` `).filter((t) => !e.includes(t))
        this.attributes.set(`class`, t.join(` `))
      },
      toggle: (e) => {
        this.classList.contains(e) ? this.classList.remove(e) : this.classList.add(e)
      },
      contains: (e) => (this.attributes.get(`class`) || ``).split(` `).includes(e)
    }
    _innerHTML = ``
    get innerHTML() {
      return this._innerHTML
    }
    set innerHTML(e) {
      ;((this._innerHTML = e),
        this.tagName === `template` && this.content && (this.content.childrenList = [e]))
    }
    constructor(e = `div`) {
      ;((this.tagName = e.toLowerCase()), this.tagName === `template` && (this.content = new we()))
    }
    get hidden() {
      return this.hasAttribute(`hidden`)
    }
    set hidden(e) {
      e ? this.setAttribute(`hidden`, ``) : this.removeAttribute(`hidden`)
    }
    setAttribute(e, t) {
      this.attributes.set(e, t)
    }
    getAttribute(e) {
      return this.attributes.get(e) || null
    }
    removeAttribute(e) {
      this.attributes.delete(e)
    }
    hasAttribute(e) {
      return this.attributes.has(e)
    }
    appendChild(e) {
      return (this.childrenList.push(e), e)
    }
    attachShadow(e) {
      return ((this.shadowRoot = new Ee(this, e)), this.shadowRoot)
    }
    querySelector(e) {
      let t = this.querySelectorAll(e)
      return t.length > 0 ? t[0] : null
    }
    querySelectorAll(e) {
      let t = []
      return (Ce(this.childrenList, e, t), t)
    }
    addEventListener(e, t) {
      let n = this.eventListeners.get(e) || new Set()
      ;(n.add(t), this.eventListeners.set(e, n))
    }
    removeEventListener(e, t) {
      let n = this.eventListeners.get(e)
      n && (n.delete(t), n.size === 0 && this.eventListeners.delete(e))
    }
    dispatchEvent(e) {
      let t = this.eventListeners.get(e.type)
      if (!t || t.size === 0) return !0
      for (let n of t) typeof n == `function` ? n.call(this, e) : n.handleEvent(e)
      return !e.defaultPrevented
    }
    serialize(e) {
      typeof this._preSerialize == `function` && this._preSerialize()
      let t = e || this._ssrTag || this.tagName,
        n = Array.from(this.attributes.entries())
          .map(([e, t]) => ` ${e}="${be(t)}"`)
          .join(``),
        r = Array.from(this.inlineStyles.entries())
          .map(([e, t]) => `${e}:${t}`)
          .join(`;`),
        i = r ? ` style="${be(r)}"` : ``,
        a = ``
      return (
        this.shadowRoot && (a += this.shadowRoot.serialize()),
        this.textContent === null
          ? this._innerHTML
            ? (a += this._innerHTML)
            : (a += this.childrenList
                .map((e) => (typeof e == `string` ? ye(e) : (e instanceof we, e.serialize())))
                .join(``))
          : (a += ye(this.textContent)),
        [
          `area`,
          `base`,
          `br`,
          `col`,
          `embed`,
          `hr`,
          `img`,
          `input`,
          `link`,
          `meta`,
          `param`,
          `source`,
          `track`,
          `wbr`
        ].includes(t) && !a
          ? `<${t}${n}${i} />`
          : `<${t}${n}${i}>${a}</${t}>`
      )
    }
  },
  Ee = class {
    host
    options
    childrenList = []
    adoptedStyleSheets = []
    constructor(e, t) {
      ;((this.host = e), (this.options = t))
    }
    appendChild(e) {
      return (this.childrenList.push(e), e)
    }
    querySelector(e) {
      let t = this.querySelectorAll(e)
      return t.length > 0 ? t[0] : null
    }
    querySelectorAll(e) {
      let t = []
      return (Ce(this.childrenList, e, t), t)
    }
    serialize() {
      return `<template shadowrootmode="${this.options.mode}"${this.options.delegatesFocus ? ` shadowrootdelegatesfocus` : ``}>${this.adoptedStyleSheets.map((e) => `<style>${ye(e)}</style>`).join(``)}${this.childrenList.map((e) => (typeof e == `string` ? ye(e) : (e instanceof we, e.serialize()))).join(``)}</template>`
    }
  },
  De = new Map()
function Oe(e, t) {
  w
    ? (De.set(e, t), (t.prototype._ssrTag = e))
    : customElements.get(e) || customElements.define(e, t)
}
var ke = typeof document < `u` ? HTMLElement : Te,
  Ae = class {
    _events = new Map()
    tap = (e, t) => {
      this._events.get(e) &&
        e !== Symbol.for(`NEW_LISTENER`) &&
        this.call(Symbol.for(`NEW_LISTENER`), e)
      let n = this._events.get(e) || new Set()
      return (
        typeof t == `function` ? n.add({ name: e, callback: t }) : n.add(t),
        this._events.set(e, n),
        this
      )
    }
    call = (e, ...t) => (
      (this._events.get(e) || new Set()).forEach((e) => {
        let { callback: n } = e
        n(...t)
      }),
      this
    )
    callSync = async (e, ...t) => {
      let n = this._events.get(e) || new Set()
      for (let e of n) {
        let { callback: n } = e
        await n(...t)
      }
      return this
    }
    once = (e, t) => {
      let n
      if (typeof t == `function`)
        n = {
          name: e,
          callback: (...r) => {
            ;(t(...r), this.off(e, n))
          },
          initialCallback: t
        }
      else {
        let { callback: r } = t
        n = {
          name: e,
          callback: (...t) => {
            ;(r(...t), this.off(e, n))
          },
          initialCallback: r
        }
      }
      return (this.tap(e, n), this)
    }
    off = (e, t) => {
      let n = [...(this._events.get(e) || new Set())].filter((e) => {
        if (typeof t == `function`) return e.callback !== t && e.initialCallback !== t
        {
          let { callback: n } = t
          return e.callback !== n && e.initialCallback !== n
        }
      })
      return (this._events.set(e, new Set(n)), this)
    }
  },
  je = (e = 8) =>
    Math.random()
      .toString(36)
      .substring(2, e + 2),
  Me = (e) => typeof e == `function`,
  Ne = () => {
    if (typeof window < `u`) {
      let e = navigator.userAgent.toLowerCase()
      return /ipad|ipod/.test(e)
        ? `ipad`
        : /android/.test(e)
          ? `android`
          : /iphone/.test(e)
            ? `iphone`
            : `pc`
    }
    return `pc`
  },
  Pe = typeof window < `u`,
  Fe = () => {
    if (!Pe) return !1
    let e = window.navigator.userAgent
    return !!/Android|webOS|iPhone|iPod|iPad|BlackBerry/i.test(e)
  },
  Ie = 12e4,
  Le = `__ranuts_bridge__`,
  Re = `default`,
  ze = new (class {
    bridges = new Set()
    attachedWindow = null
    handleMessage = (e) => {
      for (let t of Array.from(this.bridges)) t.receive(e)
    }
    add(e) {
      ;(this.bridges.add(e),
        typeof window < `u` &&
          this.attachedWindow !== window &&
          (window.addEventListener(`message`, this.handleMessage), (this.attachedWindow = window)))
    }
    remove(e) {
      ;(this.bridges.delete(e),
        this.bridges.size === 0 &&
          this.attachedWindow &&
          (this.attachedWindow.removeEventListener(`message`, this.handleMessage),
          (this.attachedWindow = null)))
    }
  })(),
  Be = class {
    targetWindow
    targetOrigin
    messageHandlers
    pendingRequests
    channel
    senderId
    available
    constructor(e, t = `*`, n = Re) {
      ;((this.targetOrigin = t),
        (this.channel = n),
        (this.senderId = je(12)),
        (this.messageHandlers = new Map()),
        (this.pendingRequests = new Map()),
        (this.available = typeof window < `u`),
        this.available
          ? ((this.targetWindow = e ?? window), ze.add(this))
          : (this.targetWindow = void 0))
    }
    post(e, t) {
      let n = { ...t, __bridge: Le, channel: this.channel, senderId: this.senderId }
      e.postMessage(n, this.targetOrigin)
    }
    receive = (e) => {
      if (
        !this.available ||
        (this.targetOrigin !== `*` && e.origin !== this.targetOrigin) ||
        (e.source && e.source !== this.targetWindow)
      )
        return
      let t = e.data
      if (
        !t ||
        typeof t != `object` ||
        t.__bridge !== `__ranuts_bridge__` ||
        (t.channel ?? `default`) !== this.channel
      )
        return
      let { type: n, payload: r, id: i, isResponse: a, isError: o, senderId: s } = t
      if (a && i) {
        let e = this.pendingRequests.get(i)
        e &&
          (o ? e.reject(Error(typeof r == `string` ? r : `Bridge request failed`)) : e.resolve(r),
          this.pendingRequests.delete(i))
        return
      }
      if ((s && s === this.senderId) || typeof n != `string` || !this.messageHandlers.has(n)) return
      let c = this.messageHandlers.get(n)
      if (Me(c)) {
        let t = e.source ?? this.targetWindow
        Promise.resolve(c(r))
          .then((e) => {
            i && this.post(t, { type: n, payload: e, id: i, isResponse: !0 })
          })
          .catch((e) => {
            i &&
              this.post(t, {
                type: n,
                payload: e instanceof Error ? e.message : String(e),
                id: i,
                isResponse: !0,
                isError: !0
              })
          })
      }
    }
    on = (e, t) => {
      this.messageHandlers.set(e, t)
    }
    off = (e) => {
      this.messageHandlers.delete(e)
    }
    send = async (e, t) => {
      if (!this.available)
        return Promise.reject(
          Error(`PostMessageBridge is unavailable outside a browser environment`)
        )
      let n = je(10)
      return new Promise((r, i) => {
        let a = setTimeout(() => {
            this.pendingRequests.has(n) &&
              (this.pendingRequests.delete(n), i(Error(`Request timeout`)))
          }, Ie),
          o = (e) => {
            ;(clearTimeout(a), i(e))
          }
        this.pendingRequests.set(n, {
          resolve: (e) => {
            ;(clearTimeout(a), r(e))
          },
          reject: o
        })
        try {
          this.post(this.targetWindow, { type: e, payload: t, id: n })
        } catch (e) {
          ;(this.pendingRequests.delete(n),
            o(e instanceof Error ? e : Error(`Failed to post message`)))
        }
      })
    }
    broadcast = (e) => {
      if (this.available)
        try {
          this.post(this.targetWindow, { type: e.type, payload: e.payload })
        } catch {}
    }
    destroy = () => {
      ;(ze.remove(this),
        this.messageHandlers.clear(),
        this.pendingRequests.forEach((e) => {
          e.reject(Error(`Bridge destroyed`))
        }),
        this.pendingRequests.clear())
    }
  }
;((class e {
  static instance
  bridges = new Map()
  constructor() {}
  static getInstance() {
    return ((e.instance ||= new e()), e.instance)
  }
  connectClient = ({ id: e, targetOrigin: t, targetWindow: n, channel: r }) => {
    let i = new Be(n, t, r)
    if (((e ||= je(10)), this.bridges.has(e))) throw Error(`Bridge ${e} already exists`)
    return (this.bridges.set(e, i), { bridge: i, id: e })
  }
  getClient = (e) => this.bridges.get(e)
  removeClient = (e) => {
    let t = this.bridges.get(e)
    t && (t.destroy(), this.bridges.delete(e))
  }
  removeAllClient = () => {
    ;(this.bridges.forEach((e) => {
      e.destroy()
    }),
      this.bridges.clear())
  }
  broadcast = (e) => {
    this.bridges.forEach((t) => {
      t.broadcast(e)
    })
  }
  sendTo = (e, t, n) => {
    let r = this.getClient(e)
    return r ? r.send(t, n) : Promise.reject(Error(`Bridge ${e} not found`))
  }
}).getInstance(),
  new Ae())
var T = [
    1116352408, 1899447441, 3049323471, 3921009573, 961987163, 1508970993, 2453635748, 2870763221,
    3624381080, 310598401, 607225278, 1426881987, 1925078388, 2162078206, 2614888103, 3248222580,
    3835390401, 4022224774, 264347078, 604807628, 770255983, 1249150122, 1555081692, 1996064986,
    2554220882, 2821834349, 2952996808, 3210313671, 3336571891, 3584528711, 113926993, 338241895,
    666307205, 773529912, 1294757372, 1396182291, 1695183700, 1986661051, 2177026350, 2456956037,
    2730485921, 2820302411, 3259730800, 3345764771, 3516065817, 3600352804, 4094571909, 275423344,
    430227734, 506948616, 659060556, 883997877, 958139571, 1322822218, 1537002063, 1747873779,
    1955562222, 2024104815, 2227730452, 2361852424, 2428436474, 2756734187, 3204031479, 3329325298
  ],
  E = class {
    highOrder
    lowOrder
    constructor(e, t) {
      ;((this.highOrder = e), (this.lowOrder = t))
    }
  }
;(new E(T[0], 3609767458),
  new E(T[1], 602891725),
  new E(T[2], 3964484399),
  new E(T[3], 2173295548),
  new E(T[4], 4081628472),
  new E(T[5], 3053834265),
  new E(T[6], 2937671579),
  new E(T[7], 3664609560),
  new E(T[8], 2734883394),
  new E(T[9], 1164996542),
  new E(T[10], 1323610764),
  new E(T[11], 3590304994),
  new E(T[12], 4068182383),
  new E(T[13], 991336113),
  new E(T[14], 633803317),
  new E(T[15], 3479774868),
  new E(T[16], 2666613458),
  new E(T[17], 944711139),
  new E(T[18], 2341262773),
  new E(T[19], 2007800933),
  new E(T[20], 1495990901),
  new E(T[21], 1856431235),
  new E(T[22], 3175218132),
  new E(T[23], 2198950837),
  new E(T[24], 3999719339),
  new E(T[25], 766784016),
  new E(T[26], 2566594879),
  new E(T[27], 3203337956),
  new E(T[28], 1034457026),
  new E(T[29], 2466948901),
  new E(T[30], 3758326383),
  new E(T[31], 168717936),
  new E(T[32], 1188179964),
  new E(T[33], 1546045734),
  new E(T[34], 1522805485),
  new E(T[35], 2643833823),
  new E(T[36], 2343527390),
  new E(T[37], 1014477480),
  new E(T[38], 1206759142),
  new E(T[39], 344077627),
  new E(T[40], 1290863460),
  new E(T[41], 3158454273),
  new E(T[42], 3505952657),
  new E(T[43], 106217008),
  new E(T[44], 3606008344),
  new E(T[45], 1432725776),
  new E(T[46], 1467031594),
  new E(T[47], 851169720),
  new E(T[48], 3100823752),
  new E(T[49], 1363258195),
  new E(T[50], 3750685593),
  new E(T[51], 3785050280),
  new E(T[52], 3318307427),
  new E(T[53], 3812723403),
  new E(T[54], 2003034995),
  new E(T[55], 3602036899),
  new E(T[56], 1575990012),
  new E(T[57], 1125592928),
  new E(T[58], 2716904306),
  new E(T[59], 442776044),
  new E(T[60], 593698344),
  new E(T[61], 3733110249),
  new E(T[62], 2999351573),
  new E(T[63], 3815920427),
  new E(3391569614, 3928383900),
  new E(3515267271, 566280711),
  new E(3940187606, 3454069534),
  new E(4118630271, 4000239992),
  new E(116418474, 1914138554),
  new E(174292421, 2731055270),
  new E(289380356, 3203993006),
  new E(460393269, 320620315),
  new E(685471733, 587496836),
  new E(852142971, 1086792851),
  new E(1017036298, 365543100),
  new E(1126000580, 2618297676),
  new E(1288033470, 3409855158),
  new E(1501505948, 4234509866),
  new E(1607167915, 987167468),
  new E(1816402316, 1246189591),
  new E(0, 1),
  new E(0, 32898),
  new E(2147483648, 32906),
  new E(2147483648, 2147516416),
  new E(0, 32907),
  new E(0, 2147483649),
  new E(2147483648, 2147516545),
  new E(2147483648, 32777),
  new E(0, 138),
  new E(0, 136),
  new E(0, 2147516425),
  new E(0, 2147483658),
  new E(0, 2147516555),
  new E(2147483648, 139),
  new E(2147483648, 32905),
  new E(2147483648, 32771),
  new E(2147483648, 32770),
  new E(2147483648, 128),
  new E(0, 32778),
  new E(2147483648, 2147483658),
  new E(2147483648, 2147516545),
  new E(2147483648, 32896),
  new E(0, 2147483649),
  new E(2147483648, 2147516424))
var Ve = (e, t) => {
    if (typeof document > `u`) return
    let n = e.classList
    n.contains(t) || n.add(t)
  },
  He = (e, t) => {
    if (typeof document > `u`) return
    let n = e.classList
    n.contains(t) && n.remove(t)
  },
  Ue = () => {
    let e = 0,
      t = null
    return function (n, r = 300) {
      return function (...i) {
        let a = Date.now()
        a - e >= r
          ? (t != null && (clearTimeout(t), (t = null)), (e = a), n.apply(this, i))
          : (t ??= window.setTimeout(
              () => {
                ;((e = Date.now()), n.apply(this, i), (t = null))
              },
              r - (a - e)
            ))
      }
    }
  },
  We = new Map([
    [100, `Continue`],
    [101, `Switching Protocols`],
    [102, `Processing`],
    [103, `Early Hints`],
    [200, `OK`],
    [201, `Created`],
    [202, `Accepted`],
    [203, `Non-Authoritative Information`],
    [204, `No Content`],
    [205, `Reset Content`],
    [206, `Partial Content`],
    [207, `Multi-Status`],
    [208, `Already Reported`],
    [226, `IM Used`],
    [300, `Multiple Choices`],
    [301, `Moved Permanently`],
    [302, `Found`],
    [303, `See Other`],
    [304, `Not Modified`],
    [305, `Use Proxy`],
    [307, `Temporary Redirect`],
    [308, `Permanent Redirect`],
    [400, `Bad Request`],
    [401, `Unauthorized`],
    [402, `Payment Required`],
    [403, `Forbidden`],
    [404, `Not Found`],
    [405, `Method Not Allowed`],
    [406, `Not Acceptable`],
    [407, `Proxy Authentication Required`],
    [408, `Request Timeout`],
    [409, `Conflict`],
    [410, `Gone`],
    [411, `Length Required`],
    [412, `Precondition Failed`],
    [413, `Payload Too Large`],
    [414, `URI Too Long`],
    [415, `Unsupported Media Type`],
    [416, `Range Not Satisfiable`],
    [417, `Expectation Failed`],
    [418, `I'm a Teapot`],
    [421, `Misdirected Request`],
    [422, `Unprocessable Entity`],
    [423, `Locked`],
    [424, `Failed Dependency`],
    [425, `Too Early`],
    [426, `Upgrade Required`],
    [428, `Precondition Required`],
    [429, `Too Many Requests`],
    [431, `Request Header Fields Too Large`],
    [451, `Unavailable For Legal Reasons`],
    [500, `Internal Server Error`],
    [501, `Not Implemented`],
    [502, `Bad Gateway`],
    [503, `Service Unavailable`],
    [504, `Gateway Timeout`],
    [505, `HTTP Version Not Supported`],
    [506, `Variant Also Negotiates`],
    [507, `Insufficient Storage`],
    [508, `Loop Detected`],
    [509, `Bandwidth Limit Exceeded`],
    [510, `Not Extended`],
    [511, `Network Authentication Required`]
  ])
;((function (e) {
  let t = new Map()
  for (let [n, r] of e) t.set(r.toLowerCase(), n)
  return t
})(We),
  (function (e) {
    let t = []
    for (let [n, r] of e) t.push(n)
    return t
  })(We))
var Ge = [!1, `false`, null, void 0],
  Ke = (e) => {
    let t = e.hasAttribute(`disabled`),
      n = e.getAttribute(`disabled`)
    return !!(t && !Ge.includes(n))
  },
  qe = new Map(),
  Je = new Map(),
  Ye = (e, t) => {
    if (!(typeof document > `u`) && t) {
      if (typeof CSSStyleSheet < `u`)
        try {
          if (!qe.has(t)) {
            let e = new CSSStyleSheet()
            ;(e.replaceSync(t), qe.set(t, e))
          }
          let n = qe.get(t)
          e.adoptedStyleSheets.includes(n) || (e.adoptedStyleSheets = [...e.adoptedStyleSheets, n])
          return
        } catch {}
      if (!e.querySelector(`style[data-ranui]`)) {
        let n = document.createElement(`style`)
        ;(n.setAttribute(`data-ranui`, ``), (n.textContent = t), e.appendChild(n))
      }
    }
  },
  Xe = (e, t) => {
    if (!(typeof document > `u`) && t) {
      if (typeof CSSStyleSheet < `u`)
        try {
          if (!Je.has(t)) {
            let e = new CSSStyleSheet()
            ;(e.replaceSync(t), Je.set(t, e))
          }
          let n = Je.get(t)
          e.adoptedStyleSheets.includes(n) || (e.adoptedStyleSheets = [...e.adoptedStyleSheets, n])
          return
        } catch {}
      if (
        !Array.from(e.querySelectorAll(`style[data-ranui-sheet]`)).some((e) => e.textContent === t)
      ) {
        let n = document.createElement(`style`)
        ;(n.setAttribute(`data-ranui-sheet`, ``), (n.textContent = t), e.appendChild(n))
      }
    }
  },
  Ze = new WeakMap(),
  Qe = `@media (prefers-reduced-motion: reduce){*,*::before,*::after{animation-duration:.01ms !important;animation-iteration-count:1 !important;transition-duration:.01ms !important;scroll-behavior:auto !important}}`,
  $e = (e, t = ``, n = { mode: `closed` }) => {
    let r = e.shadowRoot || Ze.get(e) || e.attachShadow(n)
    return (
      Ze.set(e, r),
      Ye(
        r,
        t
          ? `${t}
${Qe}`
          : Qe
      ),
      r
    )
  },
  et = (e, t, n) => {
    let r = e.querySelector(t)
    if (r) return r
    let i = n()
    return (e.appendChild(i), i)
  },
  D = (e, t, n = ``) => e.getAttribute(t) ?? n,
  tt = (e, t, n, r = {}) => {
    if (r.removeEmpty && !n) {
      e.removeAttribute(t)
      return
    }
    e.setAttribute(t, n ?? ``)
  },
  nt = (e, t, n, r, i) => {
    if (n !== `sheet` || r === i) return
    let a = e.getAttribute(`sheet`) || ``
    a && Xe(t, a)
  },
  rt = class e {
    el
    constructor(e) {
      this.el = w ? new Te(e) : document.createElement(e)
    }
    id(e) {
      return (this.el.setAttribute(`id`, e), this)
    }
    class(e) {
      return (w ? this.el.attributes.set(`class`, e) : (this.el.className = e), this)
    }
    addClass(...e) {
      return (e.forEach((e) => this.el.classList.add(e)), this)
    }
    removeClass(...e) {
      return (e.forEach((e) => this.el.classList.remove(e)), this)
    }
    attr(e, t) {
      return (this.el.setAttribute(e, t), this)
    }
    attrs(e) {
      return (
        Object.entries(e).forEach(([e, t]) => {
          t != null && this.el.setAttribute(e, String(t))
        }),
        this
      )
    }
    boolAttr(e, t, n = ``) {
      return (t ? this.el.setAttribute(e, n) : this.el.removeAttribute(e), this)
    }
    part(e) {
      return (this.el.setAttribute(`part`, e), this)
    }
    data(e, t) {
      return this.attr(`data-${e}`, t)
    }
    style(e, t) {
      return (
        typeof e == `string`
          ? this.el.style.setProperty(e, t ?? ``)
          : Object.entries(e).forEach(([e, t]) => this.el.style.setProperty(e, t)),
        this
      )
    }
    cssVar(e, t) {
      let n = e.startsWith(`--`) ? e : `--${e}`
      return this.style(n, t)
    }
    aria(e, t) {
      return this.attr(`aria-${e}`, t)
    }
    role(e) {
      return this.attr(`role`, e)
    }
    tabIndex(e) {
      return this.attr(`tabindex`, String(e))
    }
    label(e) {
      return this.aria(`label`, e)
    }
    labelledBy(e) {
      return this.aria(`labelledby`, e)
    }
    describedBy(e) {
      return this.aria(`describedby`, e)
    }
    ariaHidden(e = !0) {
      return this.aria(`hidden`, String(e))
    }
    on(e, t, n) {
      return (this.el.addEventListener(e, t, n), this)
    }
    listen(e, t, n, r) {
      return (e.on(this.el, t, n, r), this)
    }
    delegate(e, t, n, r, i) {
      return (e.delegate(this.el, t, n, r, i), this)
    }
    children(...t) {
      let n = (e) => e.reduce((e, t) => (Array.isArray(t) ? e.concat(n(t)) : e.concat(t)), [])
      return (
        n(t).forEach((t) => {
          t != null &&
            (t instanceof e
              ? this.el.appendChild(t.build())
              : typeof t == `string`
                ? w
                  ? this.el.appendChild(t)
                  : this.el.appendChild(document.createTextNode(t))
                : this.el.appendChild(t))
        }),
        this
      )
    }
    replaceChildren(...e) {
      if (w) {
        let e = this.el
        e.childrenList = []
      } else this.el.replaceChildren()
      return this.children(...e)
    }
    text(e) {
      return ((this.el.textContent = e), this)
    }
    ref(e) {
      return ((e.current = this.el), this)
    }
    shadow(e = { mode: `closed` }) {
      let t = this.el.attachShadow(e)
      return new it(this.el, t, e)
    }
    build() {
      return this.el
    }
    serialize() {
      if (w) return this.el.serialize()
      let e = document.createElement(`div`)
      return (e.appendChild(this.el.cloneNode(!0)), e.innerHTML)
    }
  },
  it = class {
    root
    hostEl
    options
    constructor(e, t, n) {
      ;((this.hostEl = e), (this.root = t), (this.options = n))
    }
    children(...e) {
      let t = (e) => e.reduce((e, n) => (Array.isArray(n) ? e.concat(t(n)) : e.concat(n)), [])
      return (
        t(e).forEach((e) => {
          e != null &&
            (e instanceof rt
              ? this.root.appendChild(e.build())
              : typeof e == `string`
                ? w
                  ? this.root.appendChild(e)
                  : this.root.appendChild(document.createTextNode(e))
                : this.root.appendChild(e))
        }),
        this
      )
    }
    adoptSheet(...e) {
      return ((this.root.adoptedStyleSheets = [...this.root.adoptedStyleSheets, ...e]), this)
    }
    css(e) {
      if (w) return (this.root.adoptedStyleSheets.push(e), this)
      if (typeof CSSStyleSheet < `u`)
        try {
          let t = new CSSStyleSheet()
          return (
            t.replaceSync(e),
            (this.root.adoptedStyleSheets = [...this.root.adoptedStyleSheets, t]),
            this
          )
        } catch {}
      let t = document.createElement(`style`)
      return ((t.textContent = e), this.root.appendChild(t), this)
    }
    done() {
      return { host: this.hostEl, shadow: this.root }
    }
    serialize() {
      return w ? this.root.serialize() : this.root.innerHTML
    }
  },
  O = (e) => new rt(e),
  k = () => O(`div`),
  at = () => O(`span`),
  ot = () => O(`slot`),
  st = () => O(`button`),
  ct = () => O(`input`),
  lt = () => O(`style`),
  ut = () => O(`label`),
  dt = class {
    ac
    constructor() {
      this.ac = new AbortController()
    }
    get signal() {
      return this.ac.signal
    }
    on(e, t, n, r) {
      return (e.addEventListener(t, n, { ...r, signal: this.ac.signal }), this)
    }
    delegate(e, t, n, r, i) {
      return (
        e.addEventListener(
          n,
          (n) => {
            let i = n.target?.closest(t)
            i && e.contains(i) && r(n, i)
          },
          { ...i, signal: this.ac.signal }
        ),
        this
      )
    }
    abort() {
      ;(this.ac.abort(), (this.ac = new AbortController()))
    }
  },
  ft = `.remove-wap-active-focus{outline:0;-webkit-tap-highlight-color:transparent}.remove-wap-active-focus:active,.remove-wap-active-focus:focus{outline:0;-webkit-tap-highlight-color:transparent}:host{display:var(--ran-icon-host-display, inline-flex)}:host([spin]){animation-name:var(--ran-icon-host-spin-animation-name, rotate);animation-duration:var(--ran-icon-host-spin-animation-name, 1.4s);animation-timing-function:linear;animation-iteration-count:var(--ran-icon-host-spin-animation-name, infinite)}.ran-icon{display:var(--ran-icon-display, flex);align-items:var(--ran-icon-align-items, center);justify-content:var(--ran-icon-justify-content, center);color:var(--ran-icon-color, inherit);font-size:var(--ran-icon-font-size, 1em);margin:var(--ran-icon-margin, 0)}.ran-icon svg{width:var(--ran-icon-svg-width, 1em);height:var(--ran-icon-svg-height, 1em);fill:var(--ran-icon-svg-fill, currentColor);stroke:var(--ran-icon-svg-stroke, currentColor)}@keyframes rotate{to{transform:var(--ran-icon-keyframes-to-transform, rotate(360deg))}}`,
  pt = !1,
  mt = new Map(),
  ht = !1,
  gt = (e) => /<svg[\s>]/i.test(e),
  _t = (e) => {
    if (typeof e == `string`) return gt(e) ? e : void 0
    if (!e || typeof e != `object`) return
    let t = e,
      n = t.data
    if (typeof n == `string` && gt(n)) return n
    let r = t.default
    if (typeof r == `string` && gt(r)) return r
    if (r && typeof r == `object`) {
      let e = r
      if (typeof e.data == `string` && gt(e.data)) return e.data
    }
  },
  vt = (e, t) => {
    ht = !0
    let n = _t(t)
    n &&
      (mt.set(`inline:${e}`, n),
      typeof window < `u` &&
        window.dispatchEvent(new CustomEvent(`ranui-icon-registered`, { detail: { name: e } })))
  },
  yt = (e) => {
    ;((ht = !0),
      Object.entries(e).forEach(([e, t]) => {
        vt(e, t)
      }))
  }
Oe(
  `r-icon`,
  class extends ke {
    isDev = pt
    _events = new dt()
    static get observedAttributes() {
      return [`name`, `size`, `color`, `spin`, `decorative`, `aria-label`, `sheet`]
    }
    _icon
    _div
    _shadowDom
    _onIconRegistered = (e) => {
      let t = e.detail?.name
      t && t === this.name && !this._icon && this.setIcon()
    }
    constructor() {
      ;(super(), (this._shadowDom = $e(this, ft)))
      let e = et(this._shadowDom, `.ran-icon`, () => k().class(`ran-icon`).part(`ran-icon`).build())
      this._div = e
    }
    get name() {
      return D(this, `name`)
    }
    set name(e) {
      e && this.setAttribute(`name`, e)
    }
    get size() {
      return D(this, `size`)
    }
    set size(e) {
      e && this.setAttribute(`size`, e)
    }
    get color() {
      return D(this, `color`)
    }
    set color(e) {
      e && this.setAttribute(`color`, e)
    }
    get spin() {
      return this.hasAttribute(`spin`)
    }
    set spin(e) {
      e ? this.setAttribute(`spin`, ``) : this.removeAttribute(`spin`)
    }
    get decorative() {
      let e = this.getAttribute(`decorative`)
      return e == null ? !this.hasAttribute(`aria-label`) : e !== `false` && e !== `0`
    }
    set decorative(e) {
      this.setAttribute(`decorative`, e ? `true` : `false`)
    }
    get ariaLabel() {
      return D(this, `aria-label`)
    }
    set ariaLabel(e) {
      tt(this, `aria-label`, e, { removeEmpty: !0 })
    }
    get sheet() {
      return D(this, `sheet`)
    }
    set sheet(e) {
      tt(this, `sheet`, e)
    }
    handlerExternalCss = () => {
      nt(this, this._shadowDom, `sheet`, null, this.sheet)
    }
    syncA11y = () => {
      if (this._icon) {
        if (this.decorative) {
          ;(this.setAttribute(`aria-hidden`, `true`),
            this.removeAttribute(`role`),
            this._icon.setAttribute(`aria-hidden`, `true`),
            this._icon.setAttribute(`focusable`, `false`))
          return
        }
        ;(this.removeAttribute(`aria-hidden`),
          this.setAttribute(`role`, `img`),
          this._icon.removeAttribute(`aria-hidden`),
          this._icon.setAttribute(`focusable`, `false`))
      }
    }
    setIcon = () => {
      if (typeof document > `u`) return
      this._icon &&= (this._icon.remove(), void 0)
      let e = this.name
      if (e)
        if (e.startsWith(`<svg`)) this.renderSvg(e, e)
        else
          try {
            let t = `inline:${e}`,
              n = mt.get(t)
            if (!n) {
              this.isDev && ht && console.warn(`[ranui-icon] icon not registered: ${e}`)
              return
            }
            n && this.isSvgText(n)
              ? this.renderSvg(n, e)
              : this.isDev && console.warn(`[ranui-icon] invalid svg text: ${e}`)
          } catch (t) {
            this.isDev && console.warn(`[ranui-icon] render icon failed: ${e}`, t)
          }
    }
    isSvgText = (e) => gt(e)
    parseSvg = (e) => {
      let t = new window.DOMParser().parseFromString(e, `image/svg+xml`).documentElement
      if (!t || t.tagName.toLowerCase() === `parsererror` || t.tagName.toLowerCase() !== `svg`)
        return
      let n = new XMLSerializer().serializeToString(t),
        r = O(`template`).build()
      r.innerHTML = n.trim()
      let i = r.content.firstElementChild
      if (!(!i || i.tagName.toLowerCase() !== `svg`)) return i
    }
    renderSvg = (e, t) => {
      let n = this.parseSvg(e)
      n
        ? ((this._icon = n),
          this._icon.setAttribute(`part`, `icon-svg`),
          this._icon.setAttribute(`data-name`, t),
          this._div.appendChild(this._icon),
          this.setSize(),
          this.setColor(),
          this.setSpin(),
          this.syncA11y())
        : this.isDev && console.warn(`[ranui-icon] parse svg failed: ${t}`)
    }
    setSize = () => {
      if (this._icon) {
        let e = this.size || `1em`
        ;(this._icon.setAttribute(`width`, e), this._icon.setAttribute(`height`, e))
      }
    }
    setColor = () => {
      if (this._icon) {
        let e = this.color || `currentColor`
        ;(this._icon.style.setProperty(`color`, e),
          this._icon.style.setProperty(`fill`, e),
          this._icon.style.setProperty(`stroke`, e))
      }
    }
    setSpin = () => {
      this.spin
        ? this._div.classList.add(`ran-icon-spin`)
        : this._div.classList.remove(`ran-icon-spin`)
    }
    connectedCallback() {
      ;(this._events.on(window, `ranui-icon-registered`, this._onIconRegistered),
        this.handlerExternalCss(),
        this.setIcon())
    }
    disconnectedCallback() {
      this._events.abort()
    }
    attributeChangedCallback(e, t, n) {
      t !== n &&
        (e === `name` && this.setIcon(),
        e === `size` && this.setSize(),
        e === `color` && this.setColor(),
        e === `spin` && this.setSpin(),
        (e === `decorative` || e === `aria-label`) && this.syncA11y(),
        e === `sheet` && this.handlerExternalCss())
    }
  }
)
var bt = `.remove-wap-active-focus{outline:0;-webkit-tap-highlight-color:transparent}.remove-wap-active-focus:active,.remove-wap-active-focus:focus{outline:0;-webkit-tap-highlight-color:transparent}:host([type="toast"]) .ran-message-notice{padding:8px;text-align:center;max-width:90%;margin:0 auto;word-break:break-all}:host([type="toast"]) .ran-message-notice-content{display:inline-block;padding:10px 16px;background:#000000b3;border-radius:7px;pointer-events:all}:host([type="toast"]) .ran-message-notice-content-info{align-items:center;display:flex}:host([type="toast"]) .ran-message-notice-content-info span{margin:0;padding:0;font-size:14px;font-variant:tabular-nums;list-style:none;font-feature-settings:"tnum";z-index:1010;width:100%;pointer-events:none;color:#fff}.ran-message-notice{padding:var(--ran-message-notice-padding, 8px);text-align:var(--ran-message-notice-text-align, center);max-width:var(--ran-message-notice-max-width, 90%);margin:var(--ran-message-notice-margin, 0 auto);word-break:var(--ran-message-notice-word-break, break-all)}.ran-message-notice-content{display:var(--ran-message-notice-content-display, inline-block);padding:var(--ran-message-notice-content-padding, 10px 16px);background:var(--ran-message-notice-content-background, var(--ran-color-bg-elevated, #fff));border-image-source:var(--ran-message-notice-content-border-image-source, none);border-image-slice:var(--ran-message-notice-content-border-image-slice, 8);border-image-width:var(--ran-message-notice-content-border-image-width, 4px);border-image-outset:0;border-image-repeat:stretch;border-radius:var(--ran-message-notice-content-border-radius, var(--ran-radius-md, 12px));box-shadow:var(--ran-message-notice-content-box-shadow, var(--ran-shadow-menu, 0 2px 4px #0000000d, 0 8px 24px -6px #00000024));pointer-events:var(--ran-message-notice-content-pointer-events, all)}.ran-message-notice-content-info{align-items:var(--ran-message-notice-content-info-align-items, center);display:var(--ran-message-notice-content-info-display, flex)}.ran-message-notice-content-info span{margin:var(--ran-message-notice-content-info-span-margin, 0);padding:var(--ran-message-notice-content-info-span-padding, 0);color:var(--ran-message-notice-content-info-span-color, var(--ran-color-text, #000000d9));font-size:var(--ran-message-notice-content-info-span-font-size, 14px);font-variant:var(--ran-message-notice-content-info-span-font-variant, tabular-nums);list-style:var(--ran-message-notice-content-info-span-list-style, none);font-feature-settings:var(--ran-message-notice-content-info-span-font-feature-settings, "tnum");z-index:var(--ran-message-notice-content-info-span-z-index, 1010);width:var(--ran-message-notice-content-info-span-width, 100%);pointer-events:var(--ran-message-notice-content-info-span-pointer-events, none)}@keyframes rotate{to{transform:rotate(360deg)}}@keyframes MessageMoveIn{0%{padding:0;transform:translateY(-100%);opacity:0}to{padding:8px;transform:translateY(0);opacity:1}}@keyframes MessageMoveOut{0%{max-height:150px;padding:8px;opacity:1}to{max-height:0;padding:0;opacity:0}}.ranui-message{box-sizing:var(--ran-message-box-sizing, border-box);margin:var(--ran-message-margin, 0);padding:var(--ran-message-padding, 0);color:var(--ran-message-color, var(--ran-color-text, #000000d9));font-size:var(--ran-message-font-size, 14px);font-variant:var(--ran-message-font-variant, tabular-nums);line-height:var(--ran-message-line-height, 1.5715);list-style:var(--ran-message-ist-style, none);font-feature-settings:var(--ran-message-font-feature-settings, "tnum");position:var(--ran-message-position, fixed);top:var(--ran-message-top, 8px);left:var(--ran-message-left, 0);z-index:var(--ran-message-z-index, var(--ran-z-message, 1200));width:var(--ran-message-width, 100%);pointer-events:var(--ran-message-pointer-events, none)}.ranui-message .message-in{animation-name:var(--ran-message-in-animation-name, MessageMoveIn);animation-duration:var(--ran-message-in-animation-duration, .3s);animation-timing-function:var(--ran-message-in-animation-timing-function, cubic-bezier(.78, .14, .15, .86))}.ranui-message .message-leave{animation-name:var(--ran-message-leave-animation-name, MessageMoveOut);animation-duration:var(--ran-message-leave-animation-duration, .3s);animation-timing-function:var(--ran-message-leave-animation-timing-function, cubic-bezier(.78, .14, .15, .86))}`,
  xt = {
    success: !0,
    _identification: !0,
    data: `<svg t="1667965185400" class="icon" viewBox="0 0 1024 1024" version="1.1" xmlns="http://www.w3.org/2000/svg" p-id="8572" width="200" height="200"><path d="M512 64C264.6 64 64 264.6 64 512s200.6 448 448 448 448-200.6 448-448S759.4 64 512 64z m193.5 301.7l-210.6 292c-12.7 17.7-39 17.7-51.7 0L318.5 484.9c-3.8-5.3 0-12.7 6.5-12.7h46.9c10.2 0 19.9 4.9 25.9 13.3l71.2 98.8 157.2-218c6-8.3 15.6-13.3 25.9-13.3H699c6.5 0 10.3 7.4 6.5 12.7z" p-id="8573"></path></svg>`
  },
  St = {
    success: !0,
    _identification: !0,
    data: `<svg t="1667965220951" class="icon" viewBox="0 0 1024 1024" version="1.1" xmlns="http://www.w3.org/2000/svg" p-id="8711" width="200" height="200"><path d="M512 64C264.6 64 64 264.6 64 512s200.6 448 448 448 448-200.6 448-448S759.4 64 512 64z m165.4 618.2l-66-0.3L512 563.4l-99.3 118.4-66.1 0.3c-4.4 0-8-3.5-8-8 0-1.9 0.7-3.7 1.9-5.2l130.1-155L340.5 359c-1.2-1.5-1.9-3.3-1.9-5.2 0-4.4 3.6-8 8-8l66.1 0.3L512 464.6l99.3-118.4 66-0.3c4.4 0 8 3.5 8 8 0 1.9-0.7 3.7-1.9 5.2L553.5 514l130 155c1.2 1.5 1.9 3.3 1.9 5.2 0 4.4-3.6 8-8 8z" p-id="8712"></path></svg>`
  },
  Ct = {
    success: !0,
    _identification: !0,
    data: `<svg t="1667965239916" class="icon" viewBox="0 0 1024 1024" version="1.1" xmlns="http://www.w3.org/2000/svg" p-id="8850" width="200" height="200"><path d="M512 64C264.6 64 64 264.6 64 512s200.6 448 448 448 448-200.6 448-448S759.4 64 512 64z m32 664c0 4.4-3.6 8-8 8h-48c-4.4 0-8-3.6-8-8V456c0-4.4 3.6-8 8-8h48c4.4 0 8 3.6 8 8v272z m-32-344c-26.5 0-48-21.5-48-48s21.5-48 48-48 48 21.5 48 48-21.5 48-48 48z" p-id="8851"></path></svg>`
  },
  wt = {
    success: !0,
    _identification: !0,
    data: `<svg t="1667965273540" class="icon" viewBox="0 0 1024 1024" version="1.1" xmlns="http://www.w3.org/2000/svg" p-id="8989" width="200" height="200"><path d="M512 64C264.6 64 64 264.6 64 512s200.6 448 448 448 448-200.6 448-448S759.4 64 512 64z m-32 232c0-4.4 3.6-8 8-8h48c4.4 0 8 3.6 8 8v272c0 4.4-3.6 8-8 8h-48c-4.4 0-8-3.6-8-8V296z m32 440c-26.5 0-48-21.5-48-48s21.5-48 48-48 48 21.5 48 48-21.5 48-48 48z" p-id="8990"></path></svg>`
  },
  Tt = `data-ranui-message-host`,
  Et = () => `[${Tt}="true"]`,
  Dt = (e, t) => {
    let n = t?.top ?? 8,
      r = t?.zIndex ?? 1200
    ;(e.style.setProperty(`position`, `fixed`),
      e.style.setProperty(`top`, typeof n == `number` ? `${n}px` : String(n)),
      e.style.setProperty(`left`, `0`),
      e.style.setProperty(`width`, `100%`),
      e.style.setProperty(`z-index`, String(r)),
      e.style.setProperty(`pointer-events`, `none`))
  },
  Ot = (e) => (typeof document > `u` ? null : e?.getContainer?.() || document.body),
  kt = (e) => {
    if (typeof document > `u`) return null
    let t = Ot(e) || document.body,
      n = t.querySelector(Et())
    return (
      n ||
        ((n = k()
          .attr(Tt, `true`)
          .children(
            k().class(`ranui-message`).attr(`aria-live`, `polite`).attr(`aria-atomic`, `false`)
          )
          .build()),
        t.appendChild(n)),
      Dt(n, e),
      n.querySelector(`.ranui-message`)
    )
  },
  At = 300,
  jt = 3e3
yt({
  'check-circle-fill': xt,
  'close-circle-fill': St,
  'info-circle-fill': Ct,
  'warning-circle-fill': wt
})
var Mt = new Map([
    [`success`, `check-circle-fill`],
    [`warning`, `warning-circle-fill`],
    [`error`, `close-circle-fill`],
    [`info`, `info-circle-fill`],
    [`toast`, null]
  ]),
  Nt = new Map([
    [`success`, `#52c41a`],
    [`warning`, `#faad14`],
    [`error`, `#ff4d4f`],
    [`info`, `#1890ff`],
    [`toast`, `rgba(0, 0, 0, 0.7)`]
  ])
Oe(
  `r-message`,
  class extends ke {
    _info
    _notice
    _content
    _icon
    _span
    _shadowDom
    timeId
    close
    static get observedAttributes() {
      return [`type`, `content`, `sheet`]
    }
    constructor() {
      ;(super(), (this._shadowDom = $e(this, bt)))
      let e = et(this._shadowDom, `.ran-message-notice`, () =>
        k()
          .class(`ran-message-notice`)
          .children(
            k()
              .class(`ran-message-notice-content`)
              .children(k().class(`ran-message-notice-content-info`).children(O(`r-icon`), at()))
          )
          .build()
      )
      ;((this._notice = e),
        (this._content = e.querySelector(`.ran-message-notice-content`)),
        (this._info = e.querySelector(`.ran-message-notice-content-info`)),
        (this._icon = e.querySelector(`r-icon`)),
        (this._span = e.querySelector(`span`)),
        this.handlerExternalCss())
    }
    connectedCallback() {
      ;(ke.prototype.connectedCallback?.call(this),
        this.hasAttribute(`aria-atomic`) || this.setAttribute(`aria-atomic`, `true`))
    }
    get type() {
      return this.getAttribute(`type`)
    }
    set type(e) {
      e && this.setAttribute(`type`, e)
    }
    get content() {
      return this.getAttribute(`content`)
    }
    set content(e) {
      e && this.setAttribute(`content`, e)
    }
    get sheet() {
      return D(this, `sheet`)
    }
    set sheet(e) {
      tt(this, `sheet`, e)
    }
    handlerExternalCss = () => {
      nt(this, this._shadowDom, `sheet`, null, this.sheet)
    }
    setA11yRole = (e) => {
      let t = e === `error` || e === `warning`
      this.setAttribute(`role`, t ? `alert` : `status`)
    }
    setIcon = (e) => {
      let t = Mt.get(e),
        n = Nt.get(e)
      t &&
        (this._icon?.setAttribute(`name`, t),
        this._icon?.style.setProperty(`margin-right`, `8px`),
        this._icon?.setAttribute(`size`, `18`),
        n && this._icon?.setAttribute(`color`, n))
    }
    attributeChangedCallback(e, t, n) {
      t !== n &&
        (e === `content` && (this._span.textContent = n),
        e === `type` && (this.setIcon(n), this.setA11yRole(n)),
        e === `sheet` && this.handlerExternalCss())
    }
  }
)
function Pt() {
  if (typeof window > `u`) return null
  let e = (e) => (t) => {
      let n = {},
        r = O(`r-message`).class(`message`).build()
      ;(r.timeId && clearTimeout(r.timeId), r.setAttribute(`type`, e))
      let i = jt,
        a
      if (!t) return
      typeof t == `string`
        ? r.setAttribute(`content`, t)
        : (r.setAttribute(`content`, t.content),
          (a = t.close),
          (i = t.duration || jt),
          (n.top = t.top),
          (n.zIndex = t.zIndex),
          (n.getContainer = t.getContainer))
      let o = kt(n)
      if (!o) return
      let s = setTimeout(() => {
        ;(r.classList.remove(`message-in`), r.classList.add(`message-leave`), clearTimeout(s))
      }, i - At)
      ;((r.timeId = setTimeout(() => {
        ;(r.classList.remove(`message-leave`), o.removeChild(r), a && a())
      }, i)),
        o.appendChild(r),
        r.classList.add(`message-in`),
        setTimeout(() => {
          r.classList.remove(`message-in`)
        }, At))
    },
    t = {
      info: e(`info`),
      success: e(`success`),
      error: e(`error`),
      warning: e(`warning`),
      toast: e(`toast`)
    }
  return ((window.message = t), window.ranui || (window.ranui = {}), (window.ranui.message = t), t)
}
Pt()
var Ft = (() => {
    if (typeof window > `u`) return `/`; return new URL(`./`, window.location.href).href
    let e = window.location.pathname
    return e.startsWith(`/document/`) || e === `/document` ? `/document/` : `/`
  })(),
  It = (e) => e === `true` || e === `1` || e === ``
function Lt(e) {
  let t = e.toLowerCase()
  return t === `docx` || t === `doc`
    ? `word`
    : t === `xlsx` || t === `xls` || t === `csv`
      ? `cell`
      : t === `pptx` || t === `ppt`
        ? `slide`
        : null
}
function Rt(e) {
  return a(e?.toLowerCase() || ``) || `image/png`
}
var zt = {
    docx: `word`,
    doc: `word`,
    odt: `word`,
    rtf: `word`,
    txt: `word`,
    xlsx: `cell`,
    xls: `cell`,
    ods: `cell`,
    csv: `cell`,
    pptx: `slide`,
    ppt: `slide`,
    odp: `slide`
  },
  Bt = {
    png: `image/png`,
    jpg: `image/jpeg`,
    jpeg: `image/jpeg`,
    gif: `image/gif`,
    bmp: `image/bmp`,
    tiff: `image/tiff`,
    tif: `image/tiff`,
    svg: `image/svg+xml`,
    webp: `image/webp`,
    emf: `image/x-emf`,
    wmf: `image/x-wmf`,
    mp4: `video/mp4`,
    webm: `video/webm`,
    mov: `video/quicktime`,
    avi: `video/x-msvideo`,
    wmv: `video/x-ms-wmv`,
    mkv: `video/x-matroska`,
    m4v: `video/mp4`,
    mp3: `audio/mpeg`,
    wav: `audio/wav`,
    ogg: `audio/ogg`,
    m4a: `audio/mp4`,
    aac: `audio/aac`,
    wma: `audio/x-ms-wma`,
    flac: `audio/flac`
  }
async function Vt(e) {
  let t = new DecompressionStream(`deflate-raw`),
    n = t.writable.getWriter(),
    r = t.readable.getReader()
  ;(n.write(e), n.close())
  let i = [],
    a = !1
  for (; !a;) {
    let e = await r.read()
    ;((a = e.done), !a && e.value && i.push(e.value))
  }
  let o = i.reduce((e, t) => e + t.length, 0),
    s = new Uint8Array(o),
    c = 0
  for (let e of i) (s.set(e, c), (c += e.length))
  return s
}
function A(e, t) {
  return e[t] | (e[t + 1] << 8)
}
function Ht(e, t) {
  return (e[t] | (e[t + 1] << 8) | (e[t + 2] << 16) | (e[t + 3] << 24)) >>> 0
}
;(() => {
  let e = new Uint32Array(256)
  for (let t = 0; t < 256; t++) {
    let n = t
    for (let e = 0; e < 8; e++) n = n & 1 ? 3988292384 ^ (n >>> 1) : n >>> 1
    e[t] = n
  }
  return e
})()
async function Ut(e) {
  let t = {},
    n = -1
  for (let t = e.length - 22; t >= Math.max(0, e.length - 65558); t--)
    if (e[t] === 80 && e[t + 1] === 75 && e[t + 2] === 5 && e[t + 3] === 6) {
      n = t
      break
    }
  if (n === -1) return t
  let r = A(e, n + 10),
    i = Ht(e, n + 16)
  for (
    let n = 0;
    n < r &&
    !(i + 46 > e.length || !(e[i] === 80 && e[i + 1] === 75 && e[i + 2] === 1 && e[i + 3] === 2));
    n++
  ) {
    let n = A(e, i + 10),
      r = Ht(e, i + 20),
      a = A(e, i + 28),
      o = A(e, i + 30),
      s = A(e, i + 32),
      c = Ht(e, i + 42),
      l = e.slice(i + 46, i + 46 + a),
      u = new TextDecoder(`utf-8`, { fatal: !1 }).decode(l)
    i += 46 + a + o + s
    let d = [`word/media/`, `xl/media/`, `ppt/media/`].find((e) => u.startsWith(e))
    if (!d) continue
    let f = u.slice(d.length)
    if (!f || f.endsWith(`/`) || c + 30 > e.length) continue
    let p = A(e, c + 26),
      m = A(e, c + 28),
      h = c + 30 + p + m,
      g = e.slice(h, h + r)
    try {
      let e
      if (n === 0) e = g
      else if (n === 8) e = await Vt(g)
      else continue
      let r = Bt[f.split(`.`).pop()?.toLowerCase() ?? ``] ?? `application/octet-stream`,
        i =
          e.buffer instanceof ArrayBuffer
            ? e.buffer.slice(e.byteOffset, e.byteOffset + e.byteLength)
            : new Uint8Array(e).buffer,
        a = new Blob([i], { type: r })
      t[`media/${f}`] = URL.createObjectURL(a)
    } catch {}
  }
  return t
}
var Wt = {
    gif: `image/gif`,
    png: `image/png`,
    jpg: `image/jpeg`,
    jpeg: `image/jpeg`,
    svg: `image/svg+xml`,
    webp: `image/webp`,
    bmp: `image/bmp`,
    tiff: `image/tiff`,
    tif: `image/tiff`,
    emf: `image/x-emf`,
    wmf: `image/x-wmf`
  },
  Gt = class {
    x2tModule = null
    isReady = !1
    initPromise = null
    hasScriptLoaded = !1
    fontsLoaded = !1
    DOCUMENT_TYPE_MAP = zt
    WORKING_DIRS = [`/working`, `/working/media`, `/working/fonts`, `/working/themes`]
    SCRIPT_PATH = `${Ft}wasm/x2t/x2t.js`
    WASM_GZ_PATH = `${Ft}wasm/x2t/x2t.wasm.gz`
    INIT_TIMEOUT = 3e5
    async loadScript() {
      if (!this.hasScriptLoaded)
        try {
          ;(await this.prepareWasmBinary(),
            await de([this.SCRIPT_PATH]),
            (this.hasScriptLoaded = !0),
            console.log(`X2T WASM script loaded successfully`))
        } catch (e) {
          let t = `Failed to load X2T WASM script`
          throw (console.error(t, e), Error(t))
        }
    }
    async prepareWasmBinary() {
      let e = window
      if (e.Module?.wasmBinary) return
      let t = await fetch(this.WASM_GZ_PATH)
      if (!t.ok) throw Error(`Failed to fetch x2t WASM at '${this.WASM_GZ_PATH}' (${t.status})`)
      let n = await t.arrayBuffer(),
        r = new Uint8Array(n, 0, Math.min(2, n.byteLength)),
        i = r[0] === 31 && r[1] === 139,
        a
      if (i) {
        let e = new Response(n).body.pipeThrough(new DecompressionStream(`gzip`))
        a = await new Response(e).arrayBuffer()
      } else a = n
      e.Module = { ...e.Module, wasmBinary: a }
    }
    async initialize() {
      return this.isReady && this.x2tModule
        ? this.x2tModule
        : ((this.initPromise ||= this.doInitialize()), this.initPromise)
    }
    async doInitialize() {
      try {
        return (
          await this.loadScript(),
          new Promise((e, t) => {
            let n = window.Module
            if (!n) {
              t(Error(`X2T module not found after script loading`))
              return
            }
            let r = setTimeout(() => {
              this.isReady || t(Error(`X2T initialization timeout after ${this.INIT_TIMEOUT}ms`))
            }, this.INIT_TIMEOUT)
            n.onRuntimeInitialized = () => {
              try {
                ;(clearTimeout(r),
                  this.createWorkingDirectories(n),
                  (this.x2tModule = n),
                  (this.isReady = !0),
                  console.log(`X2T module initialized successfully`),
                  e(n))
              } catch (e) {
                t(e)
              }
            }
          })
        )
      } catch (e) {
        throw ((this.initPromise = null), e)
      }
    }
    async loadFontsForPdf() {
      if (this.fontsLoaded || !this.x2tModule)
        return { loaded: [...(this.fontsLoadedForPdf || [])], failed: { ...(this.fontLoadFailuresForPdf || {}) } }
      await Promise.all(
        [`DejaVuSans.ttf`, `DejaVuSans-Bold.ttf`, `LiberationSans-Regular.ttf`, `NotoSansSC-Regular.ttf`].map(async (e) => {
          try {
            let t = await fetch(`${Ft}fonts/${e}`)
            if (!t.ok) throw Error(`HTTP ${t.status}`)
            let n = new Uint8Array(await t.arrayBuffer())
            this.x2tModule.FS.writeFile(`/working/fonts/${e}`, n)
            ;((this.fontsLoadedForPdf ??= new Set()).add(e))
          } catch (t) {
            // Juscite P02-W07 A0186: record per-font failures instead of the
            // original silent `return` — missing CJK must fail the PDF export
            // by name later (convertBinToDocument), never emit a text-broken PDF.
            ;((this.fontLoadFailuresForPdf ??= {})[e] = t instanceof Error ? t.message : String(t))
          }
        })
      )
      this.fontsLoaded = !0
      return { loaded: [...(this.fontsLoadedForPdf || [])], failed: { ...(this.fontLoadFailuresForPdf || {}) } }
    }
    createWorkingDirectories(e) {
      this.WORKING_DIRS.forEach((t) => {
        try {
          e.FS.mkdir(t)
        } catch (e) {
          console.warn(`Directory ${t} may already exist:`, e)
        }
      })
    }
    getDocumentType(e) {
      let t = zt[e.toLowerCase()]
      if (!t) throw Error(`Unsupported file format: ${e}`)
      return t
    }
    sanitizeFileName(e) {
      if (typeof e != `string` || !e.trim()) return `file.bin`
      let t = e.split(`.`),
        n = t.pop() || `bin`,
        r = t
          .join(`.`)
          .replace(/[/?<>\\:*|"]/g, ``)
          .replace(/[\x00-\x1f\x80-\x9f]/g, ``)
          .replace(/^\.+$/, ``)
          .replace(/[&'%!"{}[\]]/g, ``)
      return ((r = r.trim() || `file`), `${r.slice(0, 200)}.${n}`)
    }
    executeConversion(e) {
      if (!this.x2tModule) throw Error(`X2T module not initialized`)
      let t = this.x2tModule.ccall(`main1`, `number`, [`string`], [e])
      if (t !== 0) {
        try {
          let t = this.x2tModule.FS.readFile(e, { encoding: `binary` })
          if (t instanceof Uint8Array) {
            let e = new TextDecoder(`utf-8`).decode(t)
            console.error(`Conversion failed. Parameters XML:`, e)
          } else console.error(`Conversion failed. Parameters XML:`, t)
        } catch (e) {
          console.error(`Conversion failed. Parameters XML:`, e)
        }
        let n = {
            88: `The file may be in an unsupported format (.doc binary format), password-protected, or corrupted. Try converting to .docx first.`,
            55: `DRM-protected or encrypted file cannot be opened.`,
            1: `Invalid or corrupted file.`
          },
          r = n[t] ? ` (${n[t]})` : ``
        throw Error(`Conversion failed with code: ${t}${r}`)
      }
    }
    createConversionParams(e, t, n = ``) {
      return `<?xml version="1.0" encoding="utf-8"?>
<TaskQueueDataConvert xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema">
  <m_sFileFrom>${e}</m_sFileFrom>
  <m_sThemeDir>/working/themes</m_sThemeDir>
  <m_sFileTo>${t}</m_sFileTo>
  <m_bIsNoBase64>false</m_bIsNoBase64>
  ${n}
</TaskQueueDataConvert>`
    }
    async readMediaFiles() {
      if (!this.x2tModule) return {}
      let e = {}
      try {
        let t = this.x2tModule.FS.readdir(`/working/media/`)
          .filter((e) => e !== `.` && e !== `..`)
          .map(async (e) => {
            try {
              let t = this.x2tModule.FS.readFile(`/working/media/${e}`, { encoding: `binary` }),
                n = Wt[e.split(`.`).pop()?.toLowerCase() ?? ``] ?? `application/octet-stream`,
                r = await u(new Blob([t], { type: n }))
              return { key: `media/${e}`, url: r }
            } catch (t) {
              return (console.warn(`Failed to read media file ${e}:`, t), null)
            }
          })
        ;(await Promise.all(t)).forEach((t) => {
          t && (e[t.key] = t.url)
        })
      } catch (e) {
        console.warn(`Failed to read media directory:`, e)
      }
      return e
    }
    async loadXlsxLibrary() {
      return typeof window < `u` && window.XLSX
        ? window.XLSX
        : new Promise((e, t) => {
            let n = document.createElement(`script`)
            ;((n.src = `${Ft}libs/sheetjs/xlsx.full.min.js`),
              (n.onload = () => {
                typeof window < `u` && window.XLSX
                  ? e(window.XLSX)
                  : t(Error(`Failed to load xlsx library`))
              }),
              (n.onerror = () => {
                t(Error(`Failed to load xlsx library from local file`))
              }),
              document.head.appendChild(n))
          })
    }
    async convertCsvToXlsx(e, t) {
      try {
        let n = await this.loadXlsxLibrary(),
          r
        if (e.length >= 3 && e[0] === 239 && e[1] === 187 && e[2] === 191)
          r = new TextDecoder(`utf-8`).decode(e.slice(3))
        else
          try {
            r = new TextDecoder(`utf-8`).decode(e)
          } catch {
            r = new TextDecoder(`latin1`).decode(e)
          }
        let i = n.read(r, { type: `string`, raw: !1 }),
          a = n.write(i, { type: `array`, bookType: `xlsx` }),
          o = t.replace(/\.csv$/i, `.xlsx`)
        return new File([a], o, {
          type: `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`
        })
      } catch (e) {
        throw Error(
          `Failed to convert CSV to XLSX: ${e instanceof Error ? e.message : `Unknown error`}. Please convert your CSV file to XLSX format manually and try again.`
        )
      }
    }
    async convertDocument(e) {
      await this.initialize()
      let t = e.name,
        n = t.split(`.`).pop() || o(e?.type)[0] || ``,
        r = this.getDocumentType(n)
      try {
        let i = await e.arrayBuffer(),
          a = new Uint8Array(i)
        if (n.toLowerCase() === `csv`) {
          if (a.length === 0) throw Error(`CSV file is empty`)
          ;(console.log(`CSV file detected. Converting to XLSX format...`),
            console.log(`CSV file size:`, a.length, `bytes`))
          try {
            let e = await this.convertCsvToXlsx(a, t)
            console.log(`CSV converted to XLSX, now converting with x2t...`)
            let n = await e.arrayBuffer(),
              i = new Uint8Array(n),
              o = `/working/${this.sanitizeFileName(e.name)}`,
              s = `${o}.bin`
            this.x2tModule.FS.writeFile(o, i)
            let c = this.createConversionParams(o, s, ``)
            ;(this.x2tModule.FS.writeFile(`/working/params.xml`, c),
              this.executeConversion(`/working/params.xml`))
            let l = this.x2tModule.FS.readFile(s),
              u = await this.readMediaFiles()
            return { fileName: this.sanitizeFileName(t), type: r, bin: l, media: u }
          } catch (e) {
            throw Error(
              `Failed to convert CSV file: ${e?.message || `Unknown error`}. Please ensure your CSV file is properly formatted and try again.`
            )
          }
        }
        let o = this.sanitizeFileName(t),
          s = `/working/${o}`,
          c = `${s}.bin`,
          l = {}
        if (n.toLowerCase() === `pptx`)
          try {
            l = await Ut(a)
          } catch {}
        this.x2tModule.FS.writeFile(s, a)
        let u = this.createConversionParams(s, c, ``)
        ;(this.x2tModule.FS.writeFile(`/working/params.xml`, u),
          this.executeConversion(`/working/params.xml`))
        let d = this.x2tModule.FS.readFile(c),
          f = { ...(await this.readMediaFiles()) }
        if (Object.keys(l).length > 0) {
          let e = {}
          for (let [t, n] of Object.entries(l))
            t.split(`.`).pop()?.toLowerCase() === `gif` && (e[t.replace(/\.[^.]+$/, ``)] = n)
          for (let t of Object.keys(f)) {
            let n = t.replace(/\.[^.]+$/, ``)
            e[n] && (f[t] = e[n])
          }
          for (let [e, t] of Object.entries(l)) e in f || (f[e] = t)
        }
        return { fileName: o, type: r, bin: d, media: f }
      } catch (e) {
        throw Error(
          `Document conversion failed: ${e instanceof Error ? e.message : `Unknown error`}`
        )
      }
    }
    async convertCsvDirectly(e, t, n, r) {
      let i = t
      if (!(t.length >= 3 && t[0] === 239 && t[1] === 187 && t[2] === 191)) {
        let e = new Uint8Array([239, 187, 191])
        ;((i = new Uint8Array(e.length + t.length)), i.set(e, 0), i.set(t, e.length))
      }
      let a = this.sanitizeFileName(n),
        o = `/working/${a}`,
        s = `${o}.bin`
      this.x2tModule.FS.writeFile(o, i)
      let c = this.createConversionParams(o, s, `<m_nFormatFrom>260</m_nFormatFrom>`)
      return (
        this.x2tModule.FS.writeFile(`/working/params.xml`, c),
        this.executeConversion(`/working/params.xml`),
        {
          fileName: a,
          type: r,
          bin: this.x2tModule.FS.readFile(s),
          media: await this.readMediaFiles()
        }
      )
    }
    async convertBinToDocument(e, t, n = `DOCX`) {
      await this.initialize()
      let r = this.sanitizeFileName(t).replace(/\.[^/.]+$/, ``),
        i = `${r}.bin`,
        a = `${r}.${n.toLowerCase()}`
      try {
        if (n.toUpperCase() === `CSV`) {
          let t = `${r}.xlsx`
          this.x2tModule.FS.writeFile(`/working/${i}`, e)
          let n = this.createConversionParams(`/working/${i}`, `/working/${t}`, ``)
          ;(this.x2tModule.FS.writeFile(`/working/params.xml`, n),
            this.executeConversion(`/working/params.xml`))
          let o = this.x2tModule.FS.readFile(`/working/${t}`),
            s = o instanceof Uint8Array ? o : new Uint8Array(o),
            c = await this.loadXlsxLibrary(),
            l = c.read(s, { type: `array` }),
            u = l.SheetNames[0],
            d = l.Sheets[u],
            f = c.utils.sheet_to_csv(d),
            p = new Uint8Array([239, 187, 191]),
            m = new TextEncoder().encode(f),
            h = new Uint8Array(p.length + m.length)
          return (h.set(p, 0), h.set(m, p.length), { fileName: a, data: h })
        }
        this.x2tModule.FS.writeFile(`/working/${i}`, e)
        let t = ``
        if (n === `PDF`) {
          // Juscite P02-W07 A0186: PDF export requires the CJK static font that
          // ships with this bundle; a failed read is a named failure (no fake
          // PDF with broken/garbled text). Non-PDF conversions are unaffected.
          let s = await this.loadFontsForPdf()
          if (!s.loaded.includes(`NotoSansSC-Regular.ttf`))
            throw Error(
              `PDF export missing bundled CJK font NotoSansSC-Regular.ttf (${Object.keys(s.failed).length} font asset(s) failed: ${JSON.stringify(s.failed)}); refusing to emit a text-broken PDF`
            )
          t = `<m_sFontDir>/working/fonts/</m_sFontDir>`
        }
        let o = this.createConversionParams(`/working/${i}`, `/working/${a}`, t)
        return (
          this.x2tModule.FS.writeFile(`/working/params.xml`, o),
          this.executeConversion(`/working/params.xml`),
          { fileName: a, data: this.x2tModule.FS.readFile(`/working/${a}`) }
        )
      } catch (e) {
        throw Error(
          `Bin to document conversion failed: ${e instanceof Error ? e.message : `Unknown error`}`
        )
      }
    }
    async convertBinToDocumentAndDownload(e, t, n = `DOCX`) {
      let r = await this.convertBinToDocument(e, t, n),
        i = r.data instanceof Uint8Array ? r.data : new Uint8Array(r.data)
      return (await this.saveWithFileSystemAPI(i, r.fileName), r)
    }
    async downloadFile(e, t) {
      let n = await u(new Blob([e])),
        r = document.createElement(`a`)
      ;((r.href = n),
        (r.download = t),
        (r.style.display = `none`),
        document.body.appendChild(r),
        r.click(),
        setTimeout(() => {
          ;(document.body.removeChild(r), window.URL.revokeObjectURL(n))
        }, 100))
    }
    getMimeTypeFromExtension(e) {
      return (
        {
          docx: `application/vnd.openxmlformats-officedocument.wordprocessingml.document`,
          doc: `application/msword`,
          odt: `application/vnd.oasis.opendocument.text`,
          rtf: `application/rtf`,
          txt: `text/plain`,
          pdf: `application/pdf`,
          xlsx: `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`,
          xls: `application/vnd.ms-excel`,
          ods: `application/vnd.oasis.opendocument.spreadsheet`,
          csv: `text/csv`,
          pptx: `application/vnd.openxmlformats-officedocument.presentationml.presentation`,
          ppt: `application/vnd.ms-powerpoint`,
          odp: `application/vnd.oasis.opendocument.presentation`,
          png: `image/png`,
          jpg: `image/jpeg`,
          jpeg: `image/jpeg`,
          gif: `image/gif`,
          bmp: `image/bmp`,
          webp: `image/webp`,
          svg: `image/svg+xml`
        }[e.toLowerCase()] || `application/octet-stream`
      )
    }
    getFileDescription(e) {
      return (
        {
          docx: `Word Document`,
          doc: `Word 97-2003 Document`,
          odt: `OpenDocument Text`,
          pdf: `PDF Document`,
          xlsx: `Excel Workbook`,
          xls: `Excel 97-2003 Workbook`,
          ods: `OpenDocument Spreadsheet`,
          pptx: `PowerPoint Presentation`,
          ppt: `PowerPoint 97-2003 Presentation`,
          odp: `OpenDocument Presentation`,
          txt: `Text Document`,
          rtf: `Rich Text Format`,
          csv: `CSV File`
        }[e.toLowerCase()] || `Document`
      )
    }
    async saveWithFileSystemAPI(e, t, n) {
      if (!window.showSaveFilePicker) {
        await this.downloadFile(e, t)
        return
      }
      try {
        let r = t.split(`.`).pop()?.toLowerCase() || ``,
          i = n || this.getMimeTypeFromExtension(r),
          a = await (
            await window.showSaveFilePicker({
              suggestedName: t,
              types: [{ description: this.getFileDescription(r), accept: { [i]: [`.${r}`] } }]
            })
          ).createWritable()
        ;(await a.write(e),
          await a.close(),
          window.message?.success?.(`${C(`fileSavedSuccess`)}${t}`),
          console.log(`File saved successfully:`, t))
      } catch (e) {
        if (e.name === `AbortError`) {
          console.log(`User cancelled the save operation`)
          return
        }
        throw e
      }
    }
    destroy() {
      ;((this.x2tModule = null),
        (this.isReady = !1),
        (this.initPromise = null),
        console.log(`X2T converter destroyed`))
    }
  },
  Kt = Object.fromEntries(
    Object.entries({
      UNKNOWN: 0,
      PDF: 513,
      PDFA: 521,
      DJVU: 515,
      XPS: 516,
      DOCX: 65,
      DOC: 66,
      ODT: 67,
      RTF: 68,
      TXT: 69,
      HTML: 70,
      MHT: 71,
      EPUB: 72,
      FB2: 73,
      MOBI: 74,
      DOCM: 75,
      DOTX: 76,
      DOTM: 77,
      FODT: 78,
      OTT: 79,
      DOC_FLAT: 80,
      DOCX_FLAT: 81,
      HTML_IN_CONTAINER: 82,
      DOCX_PACKAGE: 84,
      OFORM: 85,
      DOCXF: 86,
      DOCY: 4097,
      CANVAS_WORD: 8193,
      JSON: 2056,
      XLSX: 257,
      XLS: 258,
      ODS: 259,
      CSV: 260,
      XLSM: 261,
      XLTX: 262,
      XLTM: 263,
      XLSB: 264,
      FODS: 265,
      OTS: 266,
      XLSX_FLAT: 267,
      XLSX_PACKAGE: 268,
      XLSY: 4098,
      PPTX: 129,
      PPT: 130,
      ODP: 131,
      PPSX: 132,
      PPTM: 133,
      PPSM: 134,
      POTX: 135,
      POTM: 136,
      FODP: 137,
      OTP: 138,
      PPTX_PACKAGE: 139,
      IMG: 1024,
      JPG: 1025,
      TIFF: 1026,
      TGA: 1027,
      GIF: 1028,
      PNG: 1029,
      EMF: 1030,
      WMF: 1031,
      BMP: 1032,
      CR2: 1033,
      PCX: 1034,
      RAS: 1035,
      PSD: 1036,
      ICO: 1037
    }).map(([e, t]) => [t, e])
  ),
  qt = null,
  Jt = null
function Yt(e) {
  ;((qt = e.convert), (Jt = e.convertAndDownload))
}
var Xt = {},
  Zt = Promise.resolve(),
  Qt = !1,
  j = null
function $t(e) {
  return (
    {
      docx: `application/vnd.openxmlformats-officedocument.wordprocessingml.document`,
      doc: `application/msword`,
      xlsx: `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`,
      xls: `application/vnd.ms-excel`,
      csv: `text/csv`,
      pptx: `application/vnd.openxmlformats-officedocument.presentationml.presentation`,
      ppt: `application/vnd.ms-powerpoint`,
      pdf: `application/pdf`
    }[e.split(`.`).pop()?.toLowerCase() || ``] || `application/octet-stream`
  )
}
function en(e) {
  let t = !e.type || e.type === `application/octet-stream` ? $t(e.name) : e.type
  return new File([e], e.name, { type: t })
}
function tn(e) {
  if (e instanceof Uint8Array) return e
  if (e instanceof ArrayBuffer) return new Uint8Array(e)
  if (ArrayBuffer.isView(e)) {
    let t = e.buffer.slice(e.byteOffset, e.byteOffset + e.byteLength)
    return new Uint8Array(t)
  }
  throw Error(`Unsupported saved data type`)
}
function nn(e) {
  return e.split(`.`).pop()?.toUpperCase() || ``
}
function rn() {
  if (typeof window > `u`) return !1
  let e = new URLSearchParams(window.location.search),
    t = e.get(`embed`) || e.get(`embedded`)
  return window.parent !== window || t === `` || t === `1` || t === `true`
}
function an(e, t) {
  e.settled || ((e.settled = !0), e.resolve(t))
}
function on(e, t) {
  e.settled || ((e.settled = !0), e.reject(t))
}
function sn(e) {
  ;(window.clearTimeout(e.timeoutId), window.clearTimeout(e.fallbackId), j === e && (j = null))
}
async function cn(e) {
  try {
    await Promise.race([
      Zt,
      new Promise((e, t) => setTimeout(() => t(Error(`Editor operation queue timeout`)), 3e4))
    ])
  } catch (e) {
    if (e instanceof Error && e.message === `Editor operation queue timeout`)
      console.warn(`Editor operation queue timeout, proceeding anyway`)
    else throw e
  }
  let t, n
  Zt = new Promise((e, r) => {
    ;((t = e), (n = r))
  })
  try {
    let n = await e()
    return (t(), n)
  } catch (e) {
    throw (n(e), e)
  }
}
async function ln(e) {
  try {
    console.log(`Write file event:`, e)
    let { data: t } = e
    if (!t) {
      console.warn(`No data provided in writeFile event`)
      return
    }
    let { data: n, file: r, _target: i } = t
    if (!n || !(n instanceof Uint8Array)) throw Error(`Invalid image data: expected Uint8Array`)
    if (!r || typeof r != `string`) throw Error(`Invalid file name`)
    let a = Rt(r.split(`.`).pop()?.toLowerCase() || `png`),
      o = await u(new Blob([n], { type: a }))
    ;((Xt[`media/${r}`] = o),
      window.editor?.sendCommand({ command: `asc_setImageUrls`, data: { urls: Xt } }),
      window.editor?.sendCommand({
        command: `asc_writeFileCallback`,
        data: { path: o, imgName: r }
      }),
      console.log(`Successfully processed image: ${r}, URL: ${Xt}`))
  } catch (t) {
    ;(console.error(`Error handling writeFile:`, t),
      window.editor &&
        typeof window.editor.sendCommand == `function` &&
        window.editor.sendCommand({
          command: `asc_writeFileCallback`,
          data: { success: !1, error: t.message }
        }),
      e.callback &&
        typeof e.callback == `function` &&
        e.callback({ success: !1, error: t.message }))
  }
}
async function un(e) {
  if ((console.log(`Save document event:`, e), e.data && e.data.data)) {
    let { data: t, option: n } = e.data,
      { fileName: r } = x() || {},
      i = Kt[n.outputformat]
    if (
      (r && r.toLowerCase().endsWith(`.csv`)
        ? ((i = `CSV`), console.log(`Original file is CSV, forcing save as CSV format`))
        : console.log(`Saving as ${i} format (original file: ${r})`),
      j)
    ) {
      if (!qt) throw Error(`Converter callback not set`)
      let e = j
      sn(e)
      try {
        let n = await qt(t.data, r, e.targetExt || i),
          a = tn(n.data)
        an(e, new File([a], n.fileName, { type: $t(n.fileName) }))
      } catch (t) {
        throw (on(e, t instanceof Error ? t : Error(String(t))), t)
      }
    } else if (rn())
      console.warn(
        `Local save is disabled in iframe embed mode. Use document:save from the parent page.`
      )
    else if (Jt) await Jt(t.data, r, i)
    else throw Error(`Converter callback not set`)
  }
  window.editor?.sendCommand({ command: `asc_onSaveCallback`, data: { err_code: 0 } })
}
async function dn(e) {
  if (!j) {
    console.warn(
      `Local download is disabled in iframe embed mode. Use document:save from the parent page.`
    )
    return
  }
  let t = j
  sn(t)
  try {
    let n = e.data?.url
    if (!n) throw Error(`Download URL is empty`)
    let r = await fetch(n)
    if (!r.ok) throw Error(`Failed to fetch exported file: ${r.status} ${r.statusText}`)
    let i = await r.blob(),
      { fileName: a } = x() || {},
      o = `${(a || `document`).replace(/\.[^/.]+$/, ``)}.${(t.targetExt || e.data?.fileType || `XLSX`).toLowerCase()}`
    an(t, new File([i], o, { type: i.type || $t(o) }))
  } catch (e) {
    on(t, e instanceof Error ? e : Error(String(e)))
  }
}
function fn(e) {
  return cn(async () => {
    let { fileName: t, fileType: n, binData: r, media: i, readonly: a = !1 } = e
    Qt = a
    let o = !!window.editor
    if (window.editor) {
      try {
        ;(console.log(`Destroying previous editor instance...`), window.editor.destroyEditor())
        let e = o && (n === `pptx` || n === `ppt`) ? 400 : o ? 250 : 150
        await new Promise((t) => setTimeout(t, e))
      } catch (e) {
        console.warn(`Error destroying previous editor:`, e)
      }
      window.editor = void 0
    }
    let s = document.getElementById(`iframe`)
    if (s) for (; s.firstChild;) s.removeChild(s.firstChild)
    let c = o && (n === `pptx` || n === `ppt`) ? 400 : o ? 250 : 150
    await new Promise((e) => setTimeout(e, c))
    let l = ve()
    console.log(`Creating new editor instance for:`, t, `type:`, n)
    try {
      window.editor = new window.DocsAPI.DocEditor(`iframe`, {
        document: {
          title: t,
          url: t,
          fileType: n,
          permissions: { edit: !a, download: !a, chat: !1, protect: !1 }
        },
        editorConfig: {
          lang: l,
          user: { id: `guest`, name: `Guest` },
          customization: {
            zoom: -2,
            help: !1,
            about: !1,
            hideRightMenu: !0,
            features: { spellcheck: { change: !1 } },
            anonymous: { request: !1, label: `Guest` }
          }
        },
        events: {
          onAppReady: () => {
            ;(i && window.editor?.sendCommand({ command: `asc_setImageUrls`, data: { urls: i } }),
              window.editor?.sendCommand({ command: `asc_openDocument`, data: { buf: r } }))
          },
          onDocumentReady: () => {
            console.log(`${C(`documentLoaded`)}${t}`); window.parent.postMessage({type:`document:editor-ready`}, `*`)
          },
          onSave: un,
          onDownloadAs: dn,
          writeFile: ln
        }
      })
    } catch (e) {
      throw (console.error(`Error creating editor instance:`, e), e)
    }
  })
}
function pn(e) {
  ;((Qt = e),
    window.editor?.sendCommand({
      command: `processRightsChange`,
      data: { enabled: !e, message: e ? `Readonly mode` : `` }
    }))
}
function mn() {
  return Qt
}
function hn(e = `XLSX`, t = {}) {
  return window.editor
    ? Qt
      ? Promise.reject(Error(`Current document is readonly`))
      : j
        ? Promise.reject(Error(`A save request is already in progress`))
        : new Promise((n, r) => {
            let i = e.toUpperCase(),
              a = window.setTimeout(() => {
                if (!j || j.settled) return
                let { file: e, fileName: n } = x() || {},
                  r = nn(n || e?.name || ``)
                if (t.returnOriginalOnTimeout && e && r === i) {
                  let t = j
                  ;(sn(t), an(t, en(e)))
                }
              }, 8e3)
            j = {
              targetExt: i,
              resolve: n,
              reject: r,
              timeoutId: window.setTimeout(() => {
                if (!j) return
                let e = j
                ;(sn(e), on(e, Error(`Save request timed out before receiving edited file data`)))
              }, 6e4),
              fallbackId: a,
              settled: !1
            }
            let o = window.editor
            if (!o || typeof o.downloadAs != `function`) {
              let e = j
              ;(sn(e), on(e, Error(`The current editor does not support downloadAs export`)))
              return
            }
            o.downloadAs(i)
          })
    : Promise.reject(Error(`No document is open`))
}
function gn() {
  return new Promise((e, t) => {
    if (window.DocsAPI) {
      e()
      return
    }
    let n = document.createElement(`script`)
    ;((n.src = `./web-apps/apps/api/documents/api.js`),
      (n.onload = () => e()),
      (n.onerror = (e) => {
        ;(console.error(`Failed to load OnlyOffice API:`, e), alert(C(`failedToLoadEditor`)), t(e))
      }),
      document.head.appendChild(n))
  })
}
var _n = new Gt(),
  vn = () => _n.loadScript(),
  yn = () => _n.initialize(),
  bn = (e) => _n.convertDocument(e)
Yt({
  convert: (e, t, n) => _n.convertBinToDocument(e, t, n),
  convertAndDownload: (e, t, n) => _n.convertBinToDocumentAndDownload(e, t, n)
})
async function xn(e) {
  try {
    let { isNew: t, fileName: n, file: r, readonly: i = !1 } = e,
      a = n.split(`.`).pop() || o(r?.type || ``)[0] || ``
    Lt(a)
    let s
    if (t) {
      let e = pe[`.${a}`]
      if (!e) throw Error(`${C(`unsupportedFileType`)}${a}`)
      s = { bin: e }
    } else {
      if (!r) throw Error(C(`invalidFileObject`))
      s = await bn(r)
    }
    await fn({ fileName: n, fileType: a, binData: s.bin, media: s.media, readonly: i })
  } catch (e) {
    throw (
      console.error(`${C(`documentOperationFailed`)}`, e),
      alert(`${C(`documentOperationFailed`)}${e.message}`),
      e
    )
  }
}
var Sn = `.remove-wap-active-focus{outline:0;-webkit-tap-highlight-color:transparent}.remove-wap-active-focus:active,.remove-wap-active-focus:focus{outline:0;-webkit-tap-highlight-color:transparent}.ran-loading .stretch{width:var(--loading-stretch-width, 4em);height:var(--loading-stretch-height, 5em);text-align:var(--loading-stretch-text-align, center);display:var(--loading-stretch-display, flex);flex-flow:var(--loading-stretch-flex-flow, row nowrap);justify-content:var(--loading-stretch-justify-content, space-between);align-items:var(--loading-stretch-align-items, center)}@keyframes ran-loading-stretch{0%,40%,to{transform:var(--loading-stretch-keyframes-0, scaleY(.4))}20%{transform:var(--loading-stretch-keyframes-20, scaleY(1))}}.ran-loading .stretch div{background-color:var(--loading-stretch-div-background-color, var(--ran-color-primary, #4096ff));height:var(--loading-stretch-div-height, 100%);width:var(--loading-stretch-div-width, .4em);animation:var(--loading-stretch-div-animation, ran-loading-stretch 1.2s infinite ease-in-out);animation-play-state:var(--loading-stretch-div-animation-play-state, running)}.ran-loading .stretch .rect5{animation-delay:var(--loading-stretch-rect-animation-delay, -.8s)}.ran-loading .stretch .rect4{animation-delay:var(--loading-stretch-rect-animation-delay, -.9s)}.ran-loading .stretch .rect3{animation-delay:var(--loading-stretch-rect-animation-delay, -1s)}.ran-loading .stretch .rect2{animation-delay:var(--loading-stretch-rect-animation-delay, -1.1s)}.ran-loading .rotate{width:var(--loading-rotate-width, 4em);height:var(--loading-rotate-height, 4em);background:var(--loading-rotate-background, var(--ran-color-primary, #4096ff));animation:var(--loading-rotate-animation, ran-loading-rotate 1.2s infinite ease-in-out);animation-play-state:var(--loading-rotate-div-animation-play-state, running)}@keyframes ran-loading-rotate{0%{transform:var(--loading-rotate-keyframes-0, perspective(120px) rotateX(0deg) rotateY(0deg))}50%{transform:var(--loading-rotate-keyframes-50, perspective(120px) rotateX(-180.1deg) rotateY(0deg))}to{transform:var(--loading-rotate-keyframes-100, perspective(120px) rotateX(-180deg) rotateY(-179.9deg))}}.ran-loading .double-bounce{width:var(--loading-double-bounce-width, 4em);height:var(--loading-double-bounce-height, 4em);position:var(--loading-double-bounce-height, relative)}.ran-loading .double-bounce .double-bounce1{width:var(--loading-double-bounce1-width, 100%);height:var(--loading-double-bounce1-height, 100%);border-radius:var(--loading-double-bounce1-border-radius, 50%);background:var(--loading-double-bounce1-background, var(--ran-color-primary, #4096ff));opacity:var(--loading-double-bounce1-opacity, .6);position:var(--loading-double-bounce1-position, absolute);top:var(--loading-double-bounce1-top, 0);left:var(--loading-double-bounce1-left, 0);animation:var(--loading-double-bounce1-animation, ran-loading-bounce 2s infinite ease-in-out);animation-play-state:var(--loading-double-bounce1-animation-play-state, running)}.ran-loading .double-bounce .double-bounce2{width:var(--loading-double-bounce2-width, 100%);height:var(--loading-double-bounce2-height, 100%);border-radius:var(--loading-double-bounce2-border-radius, 50%);background:var(--loading-double-bounce2-background, var(--ran-color-primary, #4096ff));opacity:var(--loading-double-bounce2-opacity, .6);position:var(--loading-double-bounce2-position, absolute);top:var(--loading-double-bounce2-top, 0);left:var(--loading-double-bounce2-left, 0);animation:var(--loading-double-bounce2-animation, ran-loading-bounce 2s infinite ease-in-out);animation-delay:var(--loading-double-bounce2-animation-delay, -1s);animation-play-state:var(--loading-double-bounce2-animation-play-state, running)}@keyframes ran-loading-bounce{0%,to{transform:var(--loading-double-bounce-keyframes-0, scale(0))}50%{transform:var(--loading-double-bounce-keyframes-50, scale(1))}}.ran-loading .cube{width:var(--loading-cube-width, 2em);height:var(--loading-cube-width, 2em);position:var(--loading-cube-width, relative)}.ran-loading .cube .cube1{background:var(--loading-cube1-background, var(--ran-color-primary, #4096ff));width:var(--loading-cube1-width, 2em);height:var(--loading-cube1-height, 2em);position:var(--loading-cube1-position, absolute);top:var(--loading-cube1-top, 0);left:var(--loading-cube1-left, 0);animation:var(--loading-cube1-animation, ran-loading-cube 1.8s infinite ease-in-out);animation-play-state:var(--loading-cube1-animation-play-state, running)}.ran-loading .cube .cube2{background:var(--loading-cube2-background, var(--ran-color-primary, #4096ff));width:var(--loading-cube2-width, 2em);height:var(--loading-cube2-height, 2em);position:var(--loading-cube2-position, absolute);top:var(--loading-cube2-top, 0);left:var(--loading-cube2-left, 0);animation:var(--loading-cube2-animation, ran-loading-cube 1.8s infinite ease-in-out);animation-delay:var(--loading-cube2-animation-delay, -.9s);animation-play-state:var(--loading-cube2-animation-play-state, running)}@keyframes ran-loading-cube{25%{transform:var(--loading-cube-keyframes-25, translateX(42px) rotate(-90deg) scale(.5))}50%{transform:var(--loading-cube-keyframes-50, translateX(42px) translateY(42px) rotate(-179deg))}50.1%{transform:var(--loading-cube-keyframes-501, translateX(42px) translateY(42px) rotate(-180deg))}75%{transform:var(--loading-cube-keyframes-75, translateX(0px) translateY(42px) rotate(-270deg) scale(.5))}to{transform:var(--loading-cube-keyframes-100, rotate(-360deg))}}.ran-loading .dot{width:var(--loading-dot-width, 4em);height:var(--loading-dot-height, 4em);position:var(--loading-dot-position, relative);text-align:var(--loading-dot-text-align, center);animation:var(--loading-dot-animation, ran-loading-dot-rotate 2s infinite linear);animation-play-state:var(--loading-dot-animation-play-state, running)}.ran-loading .dot .dot1{width:var(--loading-dot1-width, 60%);height:var(--loading-dot1-height, 60%);display:var(--loading-dot1-display, inline-block);position:var(--loading-dot1-position, absolute);top:var(--loading-dot1-top, 0);background:var(--loading-dot1-background, var(--ran-color-primary, #4096ff));border-radius:var(--loading-dot1-border-radius, 100%);animation:var(--loading-dot1-animation, ran-loading-dot-bounce 2s infinite ease-in-out);animation-play-state:var(--loading-dot1-animation-play-state, running)}.ran-loading .dot .dot2{width:var(--loading-dot2-width, 60%);height:var(--loading-dot2-height, 60%);display:var(--loading-dot2-display, inline-block);position:var(--loading-dot2-position, absolute);background:var(--loading-dot2-background, var(--ran-color-primary, #4096ff));border-radius:var(--loading-dot2-border-radius, 100%);animation:var(--loading-dot2-animation, ran-loading-dot-bounce 2s infinite ease-in-out);top:var(--loading-dot2-top, auto);bottom:var(--loading-dot2-bottom, 0px);animation-delay:var(--loading-dot2-animation-delay, -1s);animation-play-state:var(--loading-dot2-animation-play-state, running)}@keyframes ran-loading-dot-rotate{to{transform:var(--loading-dot-keyframes-rotate, rotate(360deg))}}@keyframes ran-loading-dot-bounce{0%,to{transform:var(--loading-dot-keyframes-bounce-0, scale(0))}50%{transform:var(--loading-dot-keyframes-bounce-50, scale(1))}}.ran-loading .triple-bounce{width:var(--loading-triple-bounce-width, 10em);text-align:var(--loading-triple-bounce-text-align, center)}.ran-loading .triple-bounce div{width:var(--loading-triple-bounce-div-width, 2em);height:var(--loading-triple-bounce-div-height, 2em);background:var(--loading-triple-bounce-div-background, var(--ran-color-primary, #4096ff));border-radius:var(--loading-triple-bounce-div-border-radius, 100%);display:var(--loading-triple-bounce-div-display, inline-block);animation:var(--loading-triple-bounce-div-animation, ran-loading-triple-bounce 1.4s infinite ease-in-out);animation-play-state:var(--loading-triple-bounce-div-animation-play-state, running);animation-fill-mode:var(--loading-triple-bounce-div-animation-fill-mode, both)}.ran-loading .triple-bounce .triple-bounce1{animation-delay:var(--loading-triple-bounce1-animation-delay, -.32s)}.ran-loading .triple-bounce .triple-bounce2{animation-delay:var(--loading-triple-bounce2-animation-delay, -.16s)}@keyframes ran-loading-triple-bounce{0%,80%,to{transform:var(--loading-triple-bounce-keyframes-0, scale(0))}40%{transform:var(--loading-triple-bounce-keyframes-40, scale(1))}}.ran-loading .scale-out{width:var(--loading-scale-out-width, 4em);height:var(--loading-scale-out-height, 4em);background:var(--loading-scale-out-background, var(--ran-color-primary, #4096ff));border-radius:var(--loading-scale-out-border-radius, 100%);animation:var(--loading-scale-out-animation, ran-loading-scale-out 1s infinite ease-in-out);animation-play-state:var(--loading-scale-out-animation-play-state, running)}@keyframes ran-loading-scale-out{0%{transform:var(--loading-scale-out-keyframes-0-transform, scale(0))}to{transform:var(--loading-scale-out-keyframes-100-transform, scale(1));opacity:var(--loading-scale-out-keyframes-100-transform, 0)}}.ran-loading .circle{width:var(--loading-circle-width, 4em);height:var(--loading-circle-height, 4em);position:var(--loading-circle-position, relative)}.ran-loading .circle-container{position:var(--loading-circle-container-position, absolute);width:var(--loading-circle-container-width, 100%);height:var(--loading-circle-container-height, 100%)}.ran-loading .circle-container div{width:var(--loading-circle-container-div-width, 1em);height:var(--loading-circle-container-div-height, 1em);background:var(--loading-circle-container-div-background, var(--ran-color-primary, #4096ff));border-radius:var(--loading-circle-container-div-border-radius, 100%);position:var(--loading-circle-container-div-position, absolute);animation:var(--loading-circle-container-div-animation, ran-loading-circle 1.2s infinite ease-in-out);animation-play-state:var(--loading-circle-container-div-animation-play-state, running);animation-fill-mode:var(--loading-circle-container-div-animation-fill-mode, both)}.ran-loading .circle .container1 .circle2{animation-delay:var(--loading-circle-container1-circle2-animation-delay, -.9s)}.ran-loading .circle .container1 .circle3{animation-delay:var(--loading-circle-container1-circle3-animation-delay, -.6s)}.ran-loading .circle .container1 .circle4{animation-delay:var(--loading-circle-container1-circle4-animation-delay, -.3s)}.ran-loading .circle .container2{transform:var(--loading-circle-container2-transform, rotateZ(45deg))}.ran-loading .circle .container2 .circle1{animation-delay:var(--loading-circle-container2-circle1-animation-delay, -1.1s)}.ran-loading .circle .container2 .circle2{animation-delay:var(--loading-circle-container2-circle2-animation-delay, -.8s)}.ran-loading .circle .container2 .circle3{animation-delay:var(--loading-circle-container2-circle3-animation-delay, -.5s)}.ran-loading .circle .container2 .circle4{animation-delay:var(--loading-circle-container2-circle4-animation-delay, -.2s)}.ran-loading .circle .container3{transform:var(--loading-circle-container3-transform, rotateZ(90deg))}.ran-loading .circle .container3 .circle1{animation-delay:var(--loading-circle-container3-circle1-transform, -1s)}.ran-loading .circle .container3 .circle2{animation-delay:var(--loading-circle-container3-circle2-transform, -.7s)}.ran-loading .circle .container3 .circle3{animation-delay:var(--loading-circle-container3-circle3-transform, -.4s)}.ran-loading .circle .container3 .circle4{animation-delay:var(--loading-circle-container3-circle4-transform, -.1s)}.ran-loading .circle .circle1{top:var(--loading-circle1-top, 0);left:var(--loading-circle1-left, 0)}.ran-loading .circle .circle2{top:var(--loading-circle2-top, 0);right:var(--loading-circle2-right, 0)}.ran-loading .circle .circle3{right:var(--loading-circle3-right, 0);bottom:var(--loading-circle3-bottom, 0)}.ran-loading .circle .circle4{left:var(--loading-circle3-left, 0);bottom:var(--loading-circle3-bottom, 0)}@keyframes ran-loading-circle{0%,80%,to{transform:var(--loading-circle-keyframes-0, scale(0))}40%{transform:var(--loading-circle-keyframes-40, scale(1))}}@keyframes circle-line{0%{transform:var(--loading-circle-line-keyframes-from, rotate(0))}to{transform:var(--loading-circle-line-keyframes-to, rotate(359deg))}}.ran-loading .circle-line-border{width:var(--loading-circle-line-border-width, 50px);height:var(--loading-circle-line-border-height, 50px);padding:var(--loading-circle-line-border-padding, 3px);display:var(--loading-circle-line-border-display, flex);justify-content:var(--loading-circle-line-border-justify-content, center);align-items:var(--loading-circle-line-border-align-items, center);border-radius:var(--loading-circle-line-border-border-radius, 50%);background:var(--loading-circle-line-border-background, linear-gradient(0deg, rgba(63, 249, 220, .1) 33%, #3ff9dc 100%));animation:var(--loading-circle-line-border-animation, circle-line .8s linear 0s infinite);animation-play-state:var(--loading-circle-line-border-animation-play-state, running)}.ran-loading .circle-line-core{width:var(--loading-circle-line-core-width, 100%);height:var(--loading-circle-line-core-height, 100%);background:var(--loading-circle-line-core-background, #fff);border-radius:var(--loading-circle-line-core-border-radius, 50%)}@keyframes square-box1{0%{transform:var(--loading-square-box1-keyframes-0, rotate(0))}25%{transform:var(--loading-square-box1-keyframes-25, rotate(90deg))}50%{transform:var(--loading-square-box1-keyframes-50, rotate(180deg))}75%{transform:var(--loading-square-box1-keyframes-75, rotate(270deg))}to{transform:var(--loading-square-box1-keyframes-100, rotate(360deg))}}@keyframes square-box2{0%{transform:var(--loading-square-box2-keyframes-0, rotate(45deg))}25%{transform:var(--loading-square-box2-keyframes-25, rotate(-45deg))}50%{transform:var(--loading-square-box2-keyframes-50, rotate(-135deg))}75%{transform:var(--loading-square-box2-keyframes-75, rotate(-225deg))}to{transform:var(--loading-square-box2-keyframes-100, rotate(-315deg))}}.ran-loading .square-box1{width:var(--loading-square-box1-width, 50px);height:var(--loading-square-box1-height, 50px);padding:var(--loading-square-box1-padding, 3px);position:var(--loading-square-box1-position, absolute);display:var(--loading-square-box1-display, flex);justify-content:var(--loading-square-box1-justify-content, center);align-items:var(--loading-square-box1-align-items, center);background:var(--loading-square-box1-background, #ffab91);animation:var(--loading-square-box1-animation, square-box1 3s ease-in-out 0s infinite alternate);animation-play-state:var(--loading-square-box1-animation-play-state, running)}.ran-loading .square-box2{width:var(--loading-square-box2-width, 50px);height:var(--loading-square-box2-height, 50px);padding:var(--loading-square-box2-padding, 3px);left:var(--loading-square-box2-left, -50px);display:var(--loading-square-box2-display, flex);justify-content:var(--loading-square-box2-justify-content, center);align-items:var(--loading-square-box2-align-items, center);background:var(--loading-square-box2-background, #3ff9dc);transform:var(--loading-square-box2-transform, rotate(45deg));animation:var(--loading-square-box2-animation, square-box2 3s ease-in-out 0s infinite alternate);animation-play-state:var(--loading-square-box2-animation-play-state, running)}.ran-loading .square-core{width:var(--loading-square-core-width, 100%);height:var(--loading-square-core-height, 100%);background:var(--loading-square-core-background, #37474f)}.ran-loading .pulse{width:var(--loading-pulse-width, 120px);display:var(--loading-pulse-display, flex);justify-content:var(--loading-pulse-justify-content, space-between);align-items:var(--loading-pulse-align-items, center)}.ran-loading .pulse-bubble{width:var(--loading-pulse-bubble-width, 20px);height:var(--loading-pulse-bubble-height, 20px);border-radius:var(--loading-pulse-bubble-border-radius, 50%);background:var(--loading-pulse-bubble-background, #3ff9dc)}@keyframes pulse{0%{opacity:var(--loading-pulse-bubble-keyframes-from-opacity, 1);transform:var(--loading-pulse-bubble-keyframes-from-transform, scale(1))}to{opacity:var(--loading-pulse-bubble-keyframes-to-opacity, .25);transform:var(--loading-pulse-bubble-keyframes-to-transform, scale(.75))}}.ran-loading .pulse-bubble-1{animation:var(--loading-pulse-bubble-1-animation, pulse .4s ease 0s infinite alternate);animation-play-state:var(--loading-pulse-bubble-1-animation-play-state, running)}.ran-loading .pulse-bubble-2{animation:var(--loading-pulse-bubble-2-animation, pulse .4s ease .2s infinite alternate);animation-play-state:var(--loading-pulse-bubble-2-animation-play-state, running)}.ran-loading .pulse-bubble-3{animation:var(--loading-pulse-bubble-3-animation, pulse .4s ease .4s infinite alternate);animation-play-state:var(--loading-pulse-bubble-3-animation-play-state, running)}.ran-loading .solar{width:var(--loading-solar-width, 250px);height:var(--loading-solar-height, 250px);display:var(--loading-solar-display, flex);justify-content:var(--loading-solar-justify-content, center);align-items:var(--loading-solar-align-items, center)}@keyframes solar{0%{transform:var(--loading-solar-keyframes-from, rotate(0))}to{transform:var(--loading-solar-keyframes-to, rotate(359deg))}}.ran-loading .solar .orbit{position:var(--loading-solar-orbit-position, relative);display:var(--loading-solar-orbit-display, flex);justify-content:var(--loading-solar-orbit-justify-content, center);align-items:var(--loading-solar-orbit-align-items, center);border:var(--loading-solar-orbit-border, 1px solid #77777d);border-radius:var(--loading-solar-orbit-border-radius, 50%)}.ran-loading .solar .earth-orbit{width:var(--loading-solar-earth-orbit-width, 165px);height:var(--loading-solar-earth-orbit-height, 165px);animation:var(--loading-solar-earth-orbit-animation, solar 12s linear 0s infinite);animation-play-state:var(--loading-solar-earth-orbit-animation-play-state, running)}.ran-loading .solar .venus-orbit{width:var(--loading-solar-venus-orbit-width, 120px);height:var(--loading-solar-venus-orbit-height, 120px);animation:var(--loading-solar-venus-orbit-width, solar 7.4s linear 0s infinite);animation-play-state:var(--loading-solar-venus-orbit-animation-play-state, running)}.ran-loading .solar .mercury-orbit{width:var(--loading-solar-mercury-orbit-width, 90px);height:var(--loading-solar-mercury-orbit-height, 90px);animation:var(--loading-solar-mercury-orbit-animation, solar 3s linear 0s infinite);animation-play-state:var(--loading-solar-mercury-orbit-animation-play-state, running)}.ran-loading .solar .planet{position:var(--loading-solar-planet-position, absolute);top:var(--loading-solar-planet-top, -5px);width:var(--loading-solar-planet-width, 10px);height:var(--loading-solar-planet-height, 10px);border-radius:var(--loading-solar-planet-border-radius, 50%);background:var(--loading-solar-planet-background, #3ff9dc)}.ran-loading .solar .sun{width:var(--loading-solar-sun-width, 35px);height:var(--loading-solar-sun-height, 35px);border-radius:var(--loading-solar-sun-border-radius, 50%);background:var(--loading-solar-sun-background, #ffab91)}.ran-loading .cube-fold{width:var(--loading-cube-fold-width, 4em);height:var(--loading-cube-fold-height, 4em);position:var(--loading-cube-fold-position, relative);margin:var(--loading-cube-fold-margin, auto);transform:var(--loading-cube-fold-transform, rotateZ(45deg))}@keyframes cube-fold{0%,10%{transform:var(--loading-cube-fold-keyframes-0-transform, perspective(140px) rotateX(-180deg));opacity:var(--loading-cube-fold-keyframes-0-opacity, 0)}25%,75%{transform:var(--loading-cube-fold-keyframes-25-transform, perspective(140px) rotateX(0deg));opacity:var(--loading-cube-fold-keyframes-25-opacity, 1)}90%,to{transform:var(--loading-cube-fold-keyframes-90-transform, perspective(140px) rotateY(180deg));opacity:var(--loading-cube-fold-keyframes-90-opacity, 0)}}.ran-loading .cube-fold-item{float:var(--loading-cube-fold-item-float, left);width:var(--loading-cube-fold-item-width, 50%);height:var(--loading-cube-fold-item-height, 50%);position:var(--loading-cube-fold-item-position, relative);transform:var(--loading-cube-fold-item-transform, scale(1.1))}.ran-loading .cube-fold-item:before{content:var(--loading-cube-fold-item-before-content, " ");position:var(--loading-cube-fold-item-before-position, absolute);top:var(--loading-cube-fold-item-before-top, 0);left:var(--loading-cube-fold-item-before-left, 0);width:var(--loading-cube-fold-item-before-width, 100%);height:var(--loading-cube-fold-item-before-height, 100%);background:var(--loading-cube-fold-item-before-background, #337ab7);animation:var(--loading-cube-fold-item-before-animation, cube-fold 2.4s infinite linear both);animation-play-state:var(--loading-cube-fold-item-before-animation-play-state, running);transform-origin:var(--loading-cube-fold-item-before-transform-origin, 100% 100%)}.ran-loading .cube-fold-item-2{transform:var(--loading-cube-fold-item-2-transform, scale(1.1) rotateZ(90deg))}.ran-loading .cube-fold-item-2:before{animation-delay:var(--loading-cube-fold-item-2-before-animation-delay, .3s)}.ran-loading .cube-fold-item-3{transform:var(--loading-cube-fold-item-3-transform, scale(1.1) rotateZ(270deg))}.ran-loading .cube-fold-item-3:before{animation-delay:var(--loading-cube-fold-item-3-before-animation-delay, .9s)}.ran-loading .cube-fold-item-4{transform:var(--loading-cube-fold-item-4-transform, scale(1.1) rotateZ(180deg))}.ran-loading .cube-fold-item-4:before{animation-delay:var(--loading-cube-fold-item-4-before-animation-delay, .6s)}.ran-loading .circle-fold{width:var(--loading-circle-fold-width, 4em);height:var(--loading-circle-fold-height, 4em);position:var(--loading-circle-fold-position, relative);margin:var(--loading-circle-fold-margin, auto)}@keyframes circle-fold{0%,39%,to{opacity:var(--loading-circle-fold-keyframes-0-opacity, 0)}40%{opacity:var(--loading-circle-fold-keyframes-40-opacity, 1)}}.ran-loading .circle-fold-item{width:var(--loading-circle-fold-item-width, 100%);height:var(--loading-circle-fold-item-height, 100%);position:var(--loading-circle-fold-item-position, absolute);left:var(--loading-circle-fold-item-left, 0);top:var(--loading-circle-fold-item-top, 0)}.ran-loading .circle-fold-item:before{content:var(--loading-circle-fold-item-before-content, " ");display:var(--loading-circle-fold-item-before-display, block);margin:var(--loading-circle-fold-item-before-margin, 0 auto);width:var(--loading-circle-fold-item-before-width, 15%);height:var(--loading-circle-fold-item-before-height, 15%);background:var(--loading-circle-fold-item-before-background, #337ab7);border-radius:var(--loading-circle-fold-item-before-border-radius, 100%);animation:var(--loading-circle-fold-item-before-animation, circle-fold 1.2s infinite ease-in-out both);animation-play-state:var(--loading-circle-fold-item-before-animation-play-state, running)}.ran-loading .circle-fold-item-2{transform:var(--loading-circle-fold-item-2-transform, rotate(30deg))}.ran-loading .circle-fold-item-2:before{animation-delay:var(--loading-circle-fold-item-2-before-animation-delay, -1.1s)}.ran-loading .circle-fold-item-3{transform:var(--loading-circle-fold-item-3-transform, rotate(60deg))}.ran-loading .circle-fold-item-3:before{animation-delay:var(--loading-circle-fold-item-3-before-animation-delay, -1s)}.ran-loading .circle-fold-item-4{transform:var(--loading-circle-fold-item-4-transform, rotate(90deg))}.ran-loading .circle-fold-item-4:before{animation-delay:var(--loading-circle-fold-item-4-before-animation-delay, -.9s)}.ran-loading .circle-fold-item-5{transform:var(--loading-circle-fold-item-5-transform, rotate(120deg))}.ran-loading .circle-fold-item-5:before{animation-delay:var(--loading-circle-fold-item-5-before-animation-delay, -.8s)}.ran-loading .circle-fold-item-6{transform:var(--loading-circle-fold-item-6-transform, rotate(150deg))}.ran-loading .circle-fold-item-6:before{animation-delay:var(--loading-circle-fold-item-6-before-animation-delay, -.7s)}.ran-loading .circle-fold-item-7{transform:var(--loading-circle-fold-item-7-transform, rotate(180deg))}.ran-loading .circle-fold-item-7:before{animation-delay:var(--loading-circle-fold-item-7-before-animation-delay, -.6s)}.ran-loading .circle-fold-item-8{transform:var(--loading-circle-fold-item-8-transform, rotate(210deg))}.ran-loading .circle-fold-item-8:before{animation-delay:var(--loading-circle-fold-item-8-before-animation-delay, -.5s)}.ran-loading .circle-fold-item-9{transform:var(--loading-circle-fold-item-9-transform, rotate(240deg))}.ran-loading .circle-fold-item-9:before{animation-delay:var(--loading-circle-fold-item-9-before-animation-delay, -.4s)}.ran-loading .circle-fold-item-10{transform:var(--loading-circle-fold-item-10-transform, rotate(270deg))}.ran-loading .circle-fold-item-10:before{animation-delay:var(--loading-circle-fold-item-10-before-animation-delay, -.3s)}.ran-loading .circle-fold-item-11{transform:var(--loading-circle-fold-item-11-transform, rotate(300deg))}.ran-loading .circle-fold-item-11:before{animation-delay:var(--loading-circle-fold-item-11-before-animation-delay, -.2s)}.ran-loading .circle-fold-item-12{transform:var(--loading-circle-fold-item-12-transform, rotate(330deg))}.ran-loading .circle-fold-item-12:before{animation-delay:var(--loading-circle-fold-item-12-before-animation-delay, -.1s)}.ran-loading .cube-grid{width:var(--loading-cube-grid-width, 4em);height:var(--loading-cube-grid-height, 4em);margin:var(--loading-cube-grid-margin, auto)}@keyframes cube-grid{0%,70%,to{transform:var(--loading-cube-grid-keyframes-0-transform, scale3D(1, 1, 1))}35%{transform:var(--loading-cube-grid-keyframes-35-transform, scale3D(0, 0, 1))}}.ran-loading .cube-grid-item{width:var(--loading-cube-grid-item-width, 33%);height:var(--loading-cube-grid-item-height, 33%);background:var(--loading-cube-grid-item-background, #337ab7);float:var(--loading-cube-grid-item-float, left);animation:var(--loading-cube-grid-item-animation, cube-grid 1.3s infinite ease-in-out);animation-play-state:var(--loading-cube-grid-item-animation-play-state, running)}.ran-loading .cube-grid-item-1{animation-delay:var(--loading-cube-grid-item-1-animation-delay, .2s)}.ran-loading .cube-grid-item-2{animation-delay:var(--loading-cube-grid-item-2-animation-delay, .3s)}.ran-loading .cube-grid-item-3{animation-delay:var(--loading-cube-grid-item-3-animation-delay, .4s)}.ran-loading .cube-grid-item-4{animation-delay:var(--loading-cube-grid-item-4-animation-delay, .1s)}.ran-loading .cube-grid-item-5{animation-delay:var(--loading-cube-grid-item-5-animation-delay, .2s)}.ran-loading .cube-grid-item-6{animation-delay:var(--loading-cube-grid-item-6-animation-delay, .3s)}.ran-loading .cube-grid-item-7{animation-delay:var(--loading-cube-grid-item-7-animation-delay, 0s)}.ran-loading .cube-grid-item-8{animation-delay:var(--loading-cube-grid-item-8-animation-delay, .1s)}.ran-loading .cube-grid-item-9{animation-delay:var(--loading-cube-grid-item-9-animation-delay, .2s)}.ran-loading .circle-turn{width:var(--loading-circle-turn-width, 30px);height:var(--loading-circle-turn-height, 30px);border:var(--loading-circle-turn-border, 8px solid #fff);border-right-color:var(--loading-circle-turn-border-right-color, transparent);border-top-color:var(--loading-circle-turn-border-top-color, transparent);border-radius:var(--loading-circle-turn-border-radius, 50%);box-shadow:var(--loading-circle-turn-box-shadow, 0 0 25px 2px);border-color:var(--loading-circle-turn-border-color, #f00);color:var(--loading-circle-turn-color, #cc0000);animation:var(--loading-circle-turn-animation, circle-turn 1s linear infinite normal);animation-play-state:var(--loading-circle-turn-animation-play-state, running);animation-delay:var(--loading-circle-turn-animation-delay, 0);margin:var(--loading-circle-turn-margin, 30px auto 0)}@keyframes circle-turn{0%{transform:var(--loading-circle-turn-keyframes-from-transform, rotate(0deg));opacity:var(--loading-circle-turn-keyframes-from-opacity, .2)}50%{transform:var(--loading-circle-turn-keyframes-50-transform, rotate(180deg));opacity:var(--loading-circle-turn-keyframes-50-opacity, 1)}to{transform:var(--loading-circle-turn-keyframes-50-transform, rotate(360deg));opacity:var(--loading-circle-turn-keyframes-50-opacity, .2)}}.ran-loading .circle-turn:after{display:var(--loading-circle-turn-after-display, block);width:var(--loading-circle-turn-after-width, 13px);height:var(--loading-circle-turn-after-height, 13px);margin:var(--loading-circle-turn-after-margin, 3px);border:var(--loading-circle-turn-after-border, 6px solid #f00);content:var(--loading-circle-turn-after-content, " ");border-radius:var(--loading-circle-turn-after-border-radius, 50%);border-left-color:var(--loading-circle-turn-after-border-left-color, transparent);border-bottom-color:var(--loading-circle-turn-after-border-bottom-color, transparent)}.ran-loading .circle-rotate{margin:var(--loading-circle-rotate-margin, 30px auto 0)}@keyframes spin-right{0%{transform:var(--loading-circle-rotate-keyframes-spin-right-from-transform, rotate(0deg));opacity:var(--loading-circle-rotate-keyframes-spin-right-from-opacity, var(--loading-circle-rotate-margin, .2))}50%{transform:var(--loading-circle-rotate-keyframes-spin-right-50-opacity, rotate(180deg));opacity:var(--loading-circle-rotate-keyframes-spin-right-50-opacity, 1)}to{transform:var(--loading-circle-rotate-keyframes-spin-right-to-opacity, rotate(360deg));opacity:var(--loading-circle-rotate-keyframes-spin-right-to-opacity, .2)}}@keyframes spin-left{0%{transform:var(--loading-circle-rotate-keyframes-spin-left-from-transform, rotate(0deg));opacity:var(--loading-circle-rotate-keyframes-spin-left-from-opacity, .2)}50%{transform:var(--loading-circle-rotate-keyframes-spin-left-50-transform, rotate(-180deg));opacity:var(--loading-circle-rotate-keyframes-spin-left-50-opacity, 1)}to{transform:var(--loading-circle-rotate-keyframes-spin-left-to-transform, rotate(-360deg));opacity:var(--loading-circle-rotate-keyframes-spin-left-to-opacity, .2)}}.ran-loading .circle-rotate-outer{border:var(--loading-circle-rotate-outer-border, 5px solid rgba(0, 183, 229, .9));opacity:var(--loading-circle-rotate-outer-opacity, .9);width:var(--loading-circle-rotate-outer-width, 50px);height:var(--loading-circle-rotate-outer-height, 50px);border-top-color:var(--loading-circle-rotate-outer-border-top-color, transparent);border-bottom-color:var(--loading-circle-rotate-outer-border-bottom-color, transparent);border-radius:var(--loading-circle-rotate-outer-border-radius, 50%);box-shadow:var(--loading-circle-rotate-outer-box-shadow, 0 0 35px rgba(0, 61, 76, .9));animation:var(--loading-circle-rotate-outer-animation, spin-right .5s linear infinite normal);animation-play-state:var(--loading-circle-rotate-outer-animation-play-state, running);animation-delay:var(--loading-circle-rotate-outer-animation-delay, 0);margin:var(--loading-circle-rotate-outer-margin, 0 auto)}.ran-loading .circle-rotate-inner{display:var(--loading-circle-rotate-inner-display, block);width:var(--loading-circle-rotate-inner-width, 30px);height:var(--loading-circle-rotate-inner-height, 30px);border:var(--loading-circle-rotate-inner-border, 5px solid rgba(0, 183, 229, .9));opacity:var(--loading-circle-rotate-inner-opacity, .9);border-radius:var(--loading-circle-rotate-inner-border-radius, 50%);border-left-color:var(--loading-circle-rotate-inner-border-left-color, transparent);border-bottom-color:var(--loading-circle-rotate-inner-border-bottom-color, transparent);box-shadow:var(--loading-circle-rotate-inner-box-shadow, 0 0 35px rgba(0, 61, 76, .9));position:var(--loading-circle-rotate-inner-position, relative);top:var(--loading-circle-rotate-inner-top, -50px);margin:var(--loading-circle-rotate-inner-margin, 0 auto);animation:var(--loading-circle-rotate-inner-animation, spin-left .5s linear infinite normal);animation-play-state:var(--loading-circle-rotate-inner-animation-play-state, running);animation-delay:var(--loading-circle-rotate-inner-animation-delay, 0)}@keyframes spin-right{0%{transform:var(--loading-circle-spin-keyframes-spin-right-from-transform, rotate(0deg));opacity:var(--loading-circle-spin-keyframes-spin-right-from-opacity, .2)}50%{transform:var(--loading-circle-spin-keyframes-spin-right-50-transform, rotate(180deg));opacity:var(--loading-circle-spin-keyframes-spin-right-50-opacity, 1)}to{transform:var(--loading-circle-spin-keyframes-spin-right-to-transform, rotate(360deg));opacity:var(--loading-circle-spin-keyframes-spin-right-to-opacity, .2)}}@keyframes spin-pulse{0%{transform:var(--loading-circle-spin-keyframes-spin-pulse-from-transform, rotate(160deg));opacity:var(--loading-circle-spin-keyframes-spin-pulse-from-opacity, 0);box-shadow:var(--loading-circle-spin-keyframes-spin-pulse-from-box-shadow, 0 0 1px rgba(0, 61, 76, .9))}50%{transform:var(--loading-circle-spin-keyframes-spin-pulse-50-transform, rotate(145deg));opacity:var(--loading-circle-spin-keyframes-spin-pulse-50-opacity, 1)}to{transform:var(--loading-circle-spin-keyframes-spin-pulse-to-transform, rotate(-320deg));opacity:var(--loading-circle-spin-keyframes-spin-pulse-to-opacity, 0)}}.ran-loading .circle-spin-inner{border:var(--loading-circle-spin-inner-border, 5px solid rgba(0, 229, 183, .9));opacity:var(--loading-circle-spin-inner-opacity, .9);border-left-color:var(--loading-circle-spin-inner-border-left-color, transparent);border-right-color:var(--loading-circle-spin-inner-border-right-color, transparent);border-radius:var(--loading-circle-spin-inner-border-radius, 50%);box-shadow:var(--loading-circle-spin-inner-box-shadow, 0 0 15px rgba(0, 76, 61, .9));width:var(--loading-circle-spin-inner-width, 30px);height:var(--loading-circle-spin-inner-height, 30px);position:var(--loading-circle-spin-inner-position, relative);top:var(--loading-circle-spin-inner-top, -50px);margin:var(--loading-circle-spin-inner-margin, 0 auto);animation:var(--loading-circle-spin-inner-animation, spin-right 1s linear infinite normal);animation-play-state:var(--loading-circle-spin-inner-animation-play-state, running);animation-delay:var(--loading-circle-spin-inner-animation-delay, 0)}.ran-loading .circle-spin-outer{border:var(--loading-circle-spin-inner-border, 5px solid rgba(0, 229, 183, .9));opacity:var(--loading-circle-spin-inner-border, .9);border-right-color:var(--loading-circle-spin-inner-border, transparent);border-left-color:var(--loading-circle-spin-inner-border, transparent);width:var(--loading-circle-spin-inner-border, 50px);height:var(--loading-circle-spin-inner-border, 50px);margin:var(--loading-circle-spin-inner-border, 0 auto);border-radius:var(--loading-circle-spin-inner-border, 50%);box-shadow:var(--loading-circle-spin-inner-border, 0 0 35px rgba(0, 76, 61, .9));animation:var(--loading-circle-spin-inner-border, spin-pulse 1s linear infinite normal);animation-play-state:var(--loading-circle-spin-outer-animation-play-state, running);animation-delay:var(--loading-circle-spin-inner-border, 0)}.ran-loading .dot-bar{margin:var(--loading-dot-bar-margin, 0 auto);overflow:var(--loading-dot-bar-overflow, hidden);width:var(--loading-dot-bar-width, 90px)}@keyframes pulse{0%{transform:var(--loading-dot-bar-keyframes-from-transform, scale(1.2));opacity:var(--loading-dot-bar-margin-from-opacity, 1)}to{transform:var(--loading-dot-bar-keyframes-to-transform, scale(.7));opacity:var(--loading-dot-bar-keyframes-to-opacity, .1)}}.ran-loading .dot-bar-item{background-color:var(--loading-dot-bar-item-background-color, #8aff51);background-image:var(--loading-dot-bar-item-background-image, linear-gradient(45deg, #8aff51 25%, #f1ffea));width:var(--loading-dot-bar-item-width, 10px);height:var(--loading-dot-bar-item-height, 10px);float:var(--loading-dot-bar-item-float, left);margin-left:var(--loading-dot-bar-item-margin-left, 5px);opacity:var(--loading-dot-bar-item-opacity, .1);animation:var(--loading-dot-bar-item-animation, pulse 1s linear infinite normal);animation-play-state:var(--loading-dot-bar-item-animation-play-state, running);animation-delay:var(--loading-dot-bar-item-animation-delay, 0)}.ran-loading .dot-bar-item-1{animation-delay:var(--loading-dot-bar-item-1-animation-delay, .3s)}.ran-loading .dot-bar-item-2{animation-delay:var(--loading-dot-bar-item-2-animation-delay, .2s)}.ran-loading .dot-bar-item-3{animation-delay:var(--loading-dot-bar-item-3-animation-delay, .1s)}.ran-loading .dot-bar-item-4{animation-delay:var(--loading-dot-bar-item-4-animation-delay, .2s)}.ran-loading .dot-bar-item-5{animation-delay:var(--loading-dot-bar-item-5-animation-delay, .3s)}.ran-loading .dot-circle-item{background-color:var(--loading-dot-circle-item-background-color, #f00);background-image:var(--loading-dot-circle-item-background-image, linear-gradient(90deg, #f00 25%, #ff9999));width:var(--loading-dot-circle-item-width, 3px);height:var(--loading-dot-circle-item-height, 3px);border-radius:var(--loading-dot-circle-item-border-radius, 50%);box-shadow:var(--loading-dot-circle-item-box-shadow, 0 0 5px #cc0000);margin:var(--loading-dot-circle-item-margin, 0 auto);position:var(--loading-dot-circle-item-position, relative);animation:var(--loading-dot-circle-item-animation, dot-circle 2s infinite cubic-bezier(0, 0, .35, 1) normal)}.ran-loading .dot-circle-item-1{animation-play-state:var(--loading-dot-circle-item-1-animation-play-state, running);animation-delay:var(--loading-dot-circle-item-1-animation-delay, 0)}.ran-loading .dot-circle-item-2{opacity:var(--loading-dot-circle-item-2-opacity, .7);top:var(--loading-dot-circle-item-2-top, 1px);animation-play-state:var(--loading-dot-circle-item-2-animation-play-state, running);animation-delay:var(--loading-dot-circle-item-2-animation-delay, .1s)}.ran-loading .dot-circle-item-3{opacity:var(--loading-dot-circle-item-3-opacity, .5);top:var(--loading-dot-circle-item-3-top, 2px);animation-play-state:var(--loading-dot-circle-item-3-animation-play-state, running);animation-delay:var(--loading-dot-circle-item-3-animation-delay, .2s)}.ran-loading .dot-circle-item-4{opacity:var(--loading-dot-circle-item-4-opacity, .3);top:var(--loading-dot-circle-item-4-top, 3px);animation-play-state:var(--loading-dot-circle-item-4-animation-play-state, running);animation-delay:var(--loading-dot-circle-item-4-animation-delay, .3s)}.ran-loading .dot-circle-item-5{opacity:var(--loading-dot-circle-item-5-opacity, .1);top:var(--loading-dot-circle-item-5-top, 4px);animation-play-state:var(--loading-dot-circle-item-5-animation-play-state, running);animation-delay:var(--loading-dot-circle-item-5-animation-delay, .4s)}@keyframes dot-circle{0%{transform:var(--loading-dot-circle-keyframes-from-transform, translateX(0px))}25%{transform:var(--loading-dot-circle-keyframes-25-transform, translateX(25px));animation-timing-function:ease-in}50%{transform:var(--loading-dot-circle-keyframes-50-transform, translateX(0px))}75%{transform:var(--loading-dot-circle-keyframes-75-transform, translateX(-25px));animation-timing-function:ease-in}to{transform:var(--loading-dot-circle-keyframes-to-transform, translateX(0px))}}.ran-loading .line{width:var(--loading-line-width, 32px);height:var(--loading-line-width, 32px);margin:var(--loading-line-width, 0 auto)}@keyframes line{10%{margin-top:var(--loading-line-keyframes-10-margin-top, 5px);height:var(--loading-line-keyframes-10-height, 22px);border-color:var(--loading-line-keyframes-10-border-color, #d1d8e6);background-color:var(--loading-line-keyframes-10-background-color, #bac5db)}20%{margin-top:var(--loading-line-keyframes-20-margin-top, 0px);height:var(--loading-line-keyframes-20-height, 32px);border-color:var(--loading-line-keyframes-20-border-color, #d1d7e2);background-color:var(--loading-line-keyframes-20-background-color, #bac5db)}30%{margin-top:var(--loading-line-keyframes-30-margin-top, 1px);height:var(--loading-line-keyframes-30-height, 30px);border-color:var(--loading-line-keyframes-30-border-color, #d1d8e6);background-color:var(--loading-line-keyframes-30-background-color, #bac5db)}40%{margin-top:var(--loading-line-keyframes-40-margin-top, 3px);height:var(--loading-line-keyframes-40-height, 26px)}50%{margin-top:var(--loading-line-keyframes-50-margin-top, 5px);height:var(--loading-line-keyframes-50-height, 22px)}60%{margin-top:var(--loading-line-keyframes-60-margin-top, 6px);height:var(--loading-line-keyframes-60-height, 18px)}}.ran-loading .line-item{background:var(--loading-line-item-background, #99aaca);border:var(--loading-line-item-border, 1px solid #96a6c9);float:var(--loading-line-item-float, left);margin:var(--loading-line-item-margin, 6px 4px 0 0);width:var(--loading-line-item-width, 6px);height:var(--loading-line-item-height, 18px);animation:var(--loading-line-item-animation, line 1s linear infinite normal);animation-play-state:var(--loading-line-item-animation-play-state, running);animation-delay:var(--loading-line-item-animation-delay, 0)}.ran-loading .line-item:nth-child(2){animation-delay:var(--loading-line-nth-child-2-animation-delay, .1s)}.ran-loading .line-item:last-child{margin-right:var(--loading-line-last-child-margin-right, 0);animation-delay:var(--loading-line-last-child-animation-delay, .2s)}.ran-loading .dot-pulse{width:var(--loading-dot-pulse-width, 48px);padding:var(--loading-dot-pulse-padding, 8px 5px);margin:var(--loading-dot-pulse-margin, 30px auto);overflow:var(--loading-dot-pulse-overflow, hidden)}@keyframes dot-pulse{0%{transform:var(--loading-dot-pulse-keyframes-from, scale(0))}to{transform:var(--loading-dot-pulse-keyframes-to, scale(1))}}@keyframes dot-pulse-glow{0%{transform:var(--loading-dot-pulse-keyframes-glow-from-transform, scale(0));opacity:var(--loading-dot-pulse-keyframes-glow-from-opacity, 0)}10%{transform:var(--loading-dot-pulse-keyframes-glow-10-transform, scale(1));opacity:var(--loading-dot-pulse-keyframes-glow-10-opacity, .5)}50%{transform:var(--loading-dot-pulse-keyframes-glow-50-transform, scale(1.75));opacity:var(--loading-dot-pulse-keyframes-glow-50-opacity, 0)}to{transform:var(--loading-dot-pulse-keyframes-glow-to-transform, scale(0));opacity:var(--loading-dot-pulse-keyframes-glow-to-opacity, 0)}}.ran-loading .dot-pulse-item{float:var(--loading-dot-pulse-item-float, left);position:var(--loading-dot-pulse-item-position, relative);width:var(--loading-dot-pulse-item-width, 6px);height:var(--loading-dot-pulse-item-height, 6px);border-radius:var(--loading-dot-pulse-item-border-radius, 50px);margin-left:var(--loading-dot-pulse-item-margin-left, 2px)}.ran-loading .dot-pulse-item:first-child{margin-left:var(--loading-dot-pulse-item-first-child-margin-left, 0)}.ran-loading .dot-pulse-item-dot{background-color:var(--loading-dot-pulse-item-dot-background-color, #2187e7);background-image:var(--loading-dot-pulse-item-dot-background-image, linear-gradient(90deg, #2187e7 25%, #a0eaff));width:var(--loading-dot-pulse-item-dot-width, 6px);height:var(--loading-dot-pulse-item-dot-height, 6px);border-radius:var(--loading-dot-pulse-item-dot-border-radius, 50px);transform:var(--loading-dot-pulse-item-dot-transform, scale(0));animation:var(--loading-dot-pulse-item-dot-animation, dot-pulse 1s linear forwards normal);animation-play-state:var(--loading-dot-pulse-item-dot-animation-play-state, running);animation-delay:var(--loading-dot-pulse-item-dot-animation-delay, 0)}.ran-loading .dot-pulse-item-dot-1{animation-delay:var(--loading-dot-pulse-item-dot-1-animation-delay, .5s)}.ran-loading .dot-pulse-item-dot-2{animation-delay:var(--loading-dot-pulse-item-dot-2-animation-delay, 1s)}.ran-loading .dot-pulse-item-dot-3{animation-delay:var(--loading-dot-pulse-item-dot-3-animation-delay, 1.5s)}.ran-loading .dot-pulse-item-dot-4{animation-delay:var(--loading-dot-pulse-item-dot-4-animation-delay, 2s)}.ran-loading .dot-pulse-item-dot-5{animation-delay:var(--loading-dot-pulse-item-dot-5-animation-delay, 2.5s)}.ran-loading .dot-pulse-item-ball{width:var(--loading-dot-pulse-item-ball-width, 6px);height:var(--loading-dot-pulse-item-ball-height, 6px);border-radius:var(--loading-dot-pulse-item-ball-border-radius, 30px);border:var(--loading-dot-pulse-item-ball-border, 1px solid #00c6ff);box-shadow:var(--loading-dot-pulse-item-ball-box-shadow, 0 0 5px #00c6ff);position:var(--loading-dot-pulse-item-ball-position, absolute);top:var(--loading-dot-pulse-item-ball-top, -1px);left:var(--loading-dot-pulse-item-ball-left, -1px);transform:var(--loading-dot-pulse-item-ball-transform, scale(0));animation:var(--loading-dot-pulse-item-ball-animation, dot-pulse-glow 3s infinite ease-out normal);animation-play-state:var(--loading-dot-pulse-item-ball-animation-play-state, running);animation-delay:var(--loading-dot-pulse-item-ball-animation-delay, 0)}.ran-loading .dot-pulse-item-ball-1{animation-delay:var(--loading-dot-pulse-item-ball-1-animation-delay, 1.5s)}.ran-loading .dot-pulse-item-ball-2{animation-delay:var(--loading-dot-pulse-item-ball-2-animation-delay, 2s)}.ran-loading .dot-pulse-item-ball-3{animation-delay:var(--loading-dot-pulse-item-ball-3-animation-delay, 2.5s)}.ran-loading .dot-pulse-item-ball-4{animation-delay:var(--loading-dot-pulse-item-ball-4-animation-delay, 3s)}.ran-loading .dot-pulse-item-ball-5{animation-delay:var(--loading-dot-pulse-item-ball-5-animation-delay, 3.5s)}.ran-loading .line-scale{display:var(--loading-line-scale-display, block);position:var(--loading-line-scale-position, relative);overflow:var(--loading-line-scale-overflow, hidden);width:var(--loading-line-scale-width, 5em);margin:var(--loading-line-scale-margin, 30px auto);padding:var(--loading-line-scale-padding, 20px 10px)}@keyframes pound{to{transform:var(--loading-line-scale-keyframes-to-transform, scale(1.2))}}.ran-loading .line-scale-item{display:var(--loading-line-scale-item-display, block);float:var(--loading-line-scale-item-float, left);width:var(--loading-line-scale-item-width, .5em);height:var(--loading-line-scale-item-height, 3em);margin:var(--loading-line-scale-item-margin, 0 .5em 0 0);background:var(--loading-line-scale-item-background, #635863);background-image:var(--loading-line-scale-item-background-image, linear-gradient(top, #635863 25%, #3d353b));box-shadow:var(--loading-line-scale-item-box-shadow, 1px 1px 1px 0 rgba(0, 0, 0, 0), 1px 1px 1px 0 rgba(0, 0, 0, 0), 1px 1px 1px 0 rgba(0, 0, 0, 0));animation:var(--loading-line-scale-item-animation, pound .7s ease-in-out infinite alternate);animation-play-state:var(--loading-line-scale-item-animation-play-state, running);animation-delay:var(--loading-line-scale-item-animation-delay, .05s);transform-origin:var(--loading-line-scale-item-transform-origin, center bottom)}.ran-loading .line-scale-item:nth-child(2){animation-delay:var(--loading-line-scale-item--nth-child-2-animation-delay, .2s)}.ran-loading .line-scale-item:nth-child(3){animation-delay:var(--loading-line-scale-item--nth-child-3-animation-delay, .35s)}.ran-loading .line-scale-item:nth-child(4){animation-delay:var(--loading-line-scale-item--nth-child-4-animation-delay, .5s)}.ran-loading .line-scale-item:nth-child(5){animation-delay:var(--loading-line-scale-item--nth-child-5-animation-delay, .65s)}.ran-loading .text{text-align:var(--loading-text-text-align, center);text-transform:var(--loading-text-text-transform, uppercase);font-family:var(--loading-text-font-family, "Nunito", sans-serif);font-size:var(--loading-text-font-size, 4em);color:var(--loading-text-color, transparent);letter-spacing:var(--loading-text-letter-spacing, .4em)}@keyframes letters{to{text-shadow:var(--loading-text-keyframes-to-text-shadow, 0 0 2px rgba(204, 208, 212, .2), 0 0 3px rgba(0, 0, 0, .02), 0 0 0 rgba(0, 0, 0, 0), 0 0 0 rgba(255, 255, 255, 0), 0 0 0 rgba(0, 0, 0, 0), 0 0 0 rgba(255, 255, 255, 0), 0 0 0 rgba(255, 255, 255, 0))}}.ran-loading .text-item{text-shadow:var(--loading-text-item-text-shadow, 0 0 2px rgba(22, 22, 22, .9), 0 15px 25px rgba(0, 0, 0, .3), 0 -2px 3px rgba(0, 0, 0, .1), 0 -5px 10px rgba(22, 22, 22, .5), 0 5px 10px rgba(0, 0, 0, .3), 0 3px 4px rgba(22, 22, 22, .2), 0 0 20px rgba(22, 22, 22, .45));animation:var(--loading-text-item-animation, letters .85s ease-in-out infinite alternate);animation-play-state:var(--loading-text-item-animation-play-state, running);animation-delay:var(--loading-text-item-animation-delay, 0)}.ran-loading .text-item:nth-child(2){animation-delay:var(--loading-text-item-nth-child-2-animation-delay, .15s)}.ran-loading .text-item:nth-child(3){animation-delay:var(--loading-text-item-nth-child-3-animation-delay, .3s)}.ran-loading .text-item:nth-child(4){animation-delay:var(--loading-text-item-nth-child-4-animation-delay, .45s)}.ran-loading .text-item:nth-child(5){animation-delay:var(--loading-text-item-nth-child-5-animation-delay, .6s)}.ran-loading .text-item:nth-child(6){animation-delay:var(--loading-text-item-nth-child-6-animation-delay, .75s)}.ran-loading .text-item:nth-child(7){animation-delay:var(--loading-text-item-nth-child-7-animation-delay, .9s)}.ran-loading .cube-dim{height:var(--loading-cube-dim-height, 9em);width:var(--loading-cube-dim-width, 9em);padding:var(--loading-cube-dim-padding, 3em);transform:var(--loading-cube-dim-transform, rotateX(45deg) rotateZ(45deg));transform-style:var(--loading-cube-dim-transform-style, preserve-3d)}@keyframes anim{50%{transform:var(--loading-cube-dim-width, translateZ(.5em))}}.ran-loading .cube-dim-item{background-color:var(--loading-cube-dim-item-background-color, #05afd1);position:var(--loading-cube-dim-item-position, relative);transform:var(--loading-cube-dim-item-transform, translateZ(3em));transform-style:var(--loading-cube-dim-item-transform-style, preserve-3d);transition:var(--loading-cube-dim-item-transition, .25s);box-shadow:var(--loading-cube-dim-item-box-shadow, 13em 13em 1.5em rgba(0, 0, 0, .1));animation:var(--loading-cube-dim-item-animation, anim 1s infinite);animation-play-state:var(--loading-cube-dim-item-animation-play-state, running);float:var(--loading-cube-dim-item-float, left);height:var(--loading-cube-dim-item-height, 3em);width:var(--loading-cube-dim-item-width, 3em)}.ran-loading .cube-dim-item:nth-child(1){animation-delay:var(--loading-cube-dim-item-nth-child-1-animation-delay, .05s)}.ran-loading .cube-dim-item:nth-child(2){animation-delay:var(--loading-cube-dim-item-nth-child-2-animation-delay, .1s)}.ran-loading .cube-dim-item:nth-child(3){animation-delay:var(--loading-cube-dim-item-nth-child-3-animation-delay, .15s)}.ran-loading .cube-dim-item:nth-child(4){animation-delay:var(--loading-cube-dim-item-nth-child-4-animation-delay, .2s)}.ran-loading .cube-dim-item:nth-child(5){animation-delay:var(--loading-cube-dim-item-nth-child-5-animation-delay, .25s)}.ran-loading .cube-dim-item:nth-child(6){animation-delay:var(--loading-cube-dim-item-nth-child-6-animation-delay, .3s)}.ran-loading .cube-dim-item:nth-child(7){animation-delay:var(--loading-cube-dim-item-nth-child-7-animation-delay, .35s)}.ran-loading .cube-dim-item:nth-child(8){animation-delay:var(--loading-cube-dim-item-nth-child-8-animation-delay, .4s)}.ran-loading .cube-dim-item:nth-child(9){animation-delay:var(--loading-cube-dim-item-nth-child-9-animation-delay, .45s)}.ran-loading .cube-dim-item:before{content:var(--loading-cube-dim-item-before-content, "");float:var(--loading-cube-dim-item-before-float, left);height:var(--loading-cube-dim-item-before-height, 3em);position:var(--loading-cube-dim-item-before-position, absolute);width:var(--loading-cube-dim-item-before-width, 3em);background-color:var(--loading-cube-dim-item-before-background-color, #048ca7);transform:var(--loading-cube-dim-item-before-transform, rotateY(90deg) translateX(3em));transform-origin:var(--loading-cube-dim-item-before-transform-origin, 100% 0)}.ran-loading .cube-dim-item:after{content:var(--loading-cube-dim-item-after-content, "");float:var(--loading-cube-dim-item-after-float, left);height:var(--loading-cube-dim-item-after-height, 3em);position:var(--loading-cube-dim-item-after-position, absolute);width:var(--loading-cube-dim-item-after-width, 3em);background-color:var(--loading-cube-dim-item-after-background-color, #049dbc);transform:var(--loading-cube-dim-item-after-transform, rotateX(-90deg) translateY(3em));transform-origin:var(--loading-cube-dim-item-after-transform-origin, 100% 100%)}.ran-loading .dot-line{width:var(--loading-dot-line-width, 20em);height:var(--loading-dot-line-height, 20em);font-size:var(--loading-dot-line-font-size, 10px);position:var(--loading-dot-line-position, relative);display:var(--loading-dot-line-display, flex);align-items:var(--loading-dot-line-align-items, center);justify-content:var(--loading-dot-line-justify-content, center)}@keyframes dot-line{to{transform:var(--loading-dot-line-keyframes-to-transform, rotate(1turn))}}.ran-loading .dot-line-item{position:var(--loading-dot-line-item-position, absolute);border-radius:var(--loading-dot-line-item-border-radius, 50%);border-style:var(--loading-dot-line-item-order-style, solid);animation:var(--loading-dot-line-item-animation, dot-line 3s linear infinite);animation-play-state:var(--loading-dot-line-item-animation-play-state, running)}.ran-loading .dot-line-item:nth-child(1){width:var(--loading-dot-line-item-nth-child-1-width, 100%);height:var(--loading-dot-line-item-nth-child-1-height, 100%);color:var(--loading-dot-line-item-nth-child-1-color, gold);border-color:var(--loading-dot-line-item-nth-child-1-border-color, currentColor transparent transparent currentColor);border-width:var(--loading-dot-line-item-nth-child-1-border-width, .2em .2em 0em 0em);--deg: var(--loading-dot-line-item-nth-child-1-deg, -45deg);animation-direction:var(--loading-dot-line-item-nth-child-1-animation-direction, normal)}.ran-loading .dot-line-item:nth-child(2){width:var(--loading-dot-line-item-nth-child-2-width, 70%);height:var(--loading-dot-line-item-nth-child-2-height, 70%);color:var(--loading-dot-line-item-nth-child-2-color, lime);border-color:var(--loading-dot-line-item-nth-child-2-border-color, currentColor currentColor transparent transparent);border-width:var(--loading-dot-line-item-nth-child-2-border-width, .2em 0em 0em .2em);--deg: var(--loading-dot-line-item-nth-child-2-deg, -135deg);animation-direction:var(--loading-dot-line-item-nth-child-2-animation-direction, reverse)}.ran-loading .dot-line-item-circle{position:var(--loading-dot-line-item-circle-position, absolute);width:var(--loading-dot-line-item-circle-width, 50%);height:var(--loading-dot-line-item-circle-height, .1em);top:var(--loading-dot-line-item-circle-top, 50%);left:var(--loading-dot-line-item-circle-left, 50%);background-color:var(--loading-dot-line-item-circle-background-color, transparent);transform:rotate(var(--deg));transform-origin:var(--loading-dot-line-item-circle-transform-origin, left)}.ran-loading .dot-line-item-circle:before{position:var(--loading-dot-line-item-circle-before-position, absolute);top:var(--loading-dot-line-item-circle-before-top, -.5em);right:var(--loading-dot-line-item-circle-before-right, -.5em);content:var(--loading-dot-line-item-circle-before-content, "");width:var(--loading-dot-line-item-circle-before-width, 1em);height:var(--loading-dot-line-item-circle-before-height, 1em);background-color:var(--loading-dot-line-item-circle-before-background-color, currentColor);border-radius:var(--loading-dot-line-item-circle-before-border-radius, 50%);box-shadow:var(--loading-dot-line-item-circle-before-box-shadow, 0 0 2em, 0 0 4em, 0 0 6em, 0 0 8em, 0 0 10em, 0 0 0 .5em rgba(255, 255, 0, .1))}.ran-loading .arc{position:relative}@keyframes rt{to{transform:var(--loading-arc-keyframes-rt, rotate(360deg))}}@keyframes cw{0%{width:var(--loading-arc-keyframes-cw-0-width, 0);height:var(--loading-arc-keyframes-cw-0-height, 0)}75%{width:var(--loading-arc-keyframes-cw-75-width, 40px);height:var(--loading-arc-keyframes-cw-75-height, 40px)}to{width:var(--loading-arc-keyframes-cw-100-width, 0);height:var(--loading-arc-keyframes-cw-100-height, 0)}}@keyframes txt{0%{content:var(--loading-arc-keyframes-txt-0-content, "LOADING.")}50%{content:var(--loading-arc-keyframes-txt-50-content, "LOADING..")}to{content:var(--loading-arc-keyframes-txt-100-content, "LOADING...")}}.ran-loading .arc-item{margin:var(--loading-arc-item-margin, auto);width:var(--loading-arc-item-width, 100px);height:var(--loading-arc-item-height, 100px);border-radius:var(--loading-arc-item-border-radius, 50%);border-top:var(--loading-arc-item-border-top, 2px solid #ffea29);border-left:var(--loading-arc-item-border-left, 1px solid transparent);border-right:var(--loading-arc-item-border-right, 1px solid transparent);animation:var(--loading-arc-item-animation, rt 2s infinite linear);animation-play-state:var(--loading-arc-item-animation-play-state, running)}.ran-loading .arc-item:before{position:var(--loading-arc-item-before-position, absolute);margin:var(--loading-arc-item-before-margin, auto);top:var(--loading-arc-item-before-top, 0);right:var(--loading-arc-item-before-right, 0);bottom:var(--loading-arc-item-before-bottom, 0);left:var(--loading-arc-item-before-left, 0);width:var(--loading-arc-item-before-width, 70px);height:var(--loading-arc-item-before-height, 70px);border-radius:var(--loading-arc-item-before-border-radius, 50%);border-top:var(--loading-arc-item-before-border-top, 2px solid #8d29ff);border-left:var(--loading-arc-item-before-border-left, 1px solid transparent);border-right:var(--loading-arc-item-before-border-right, 1px solid transparent);animation:var(--loading-arc-item-before-animation, rt 4s infinite linear reverse);animation-play-state:var(--loading-arc-item-before-animation-play-state, running);content:var(--loading-arc-item-before-content, "")}.ran-loading .arc-item:after{position:var(--loading-arc-item-after-position, absolute);margin:var(--loading-arc-item-after-margin, auto);top:var(--loading-arc-item-after-top, 0);right:var(--loading-arc-item-after-right, 0);bottom:var(--loading-arc-item-after-bottom, 0);left:var(--loading-arc-item-after-left, 0);width:var(--loading-arc-item-after-width, 0);height:var(--loading-arc-item-after-height, 0);border-radius:var(--loading-arc-item-after-border-radius, 50%);border-top:var(--loading-arc-item-after-border-top, initial);border-left:var(--loading-arc-item-after-border-left, initial);border-right:var(--loading-arc-item-after-border-right, initial);animation:var(--loading-arc-item-after-animation, cw 1s infinite);animation-play-state:var(--loading-arc-item-after-animation-play-state, running);content:var(--loading-arc-item-after-content, "");background:var(--loading-arc-item-after-background, snow)}.ran-loading .arc h1{position:var(--loading-arc-h1-position, absolute);margin:var(--loading-arc-h1-margin, auto);top:var(--loading-arc-h1-top, 140px);left:var(--loading-arc-h1-left, 0);right:var(--loading-arc-h1-right, 0);bottom:var(--loading-arc-h1-bottom, 0);text-transform:var(--loading-arc-h1-text-transform, uppercase);text-align:var(--loading-arc-h1-text-align, center);letter-spacing:var(--loading-arc-h1-letter-spacing, .1em);font-size:var(--loading-arc-h1-font-size, 14px);font-weight:var(--loading-arc-h1-ont-weight, lighter);color:var(--loading-arc-h1-color, white)}.ran-loading .arc h1:after{animation:var(--loading-arc-h1-after-animation, txt 5s infinite);animation-play-state:var(--loading-arc-h1-after-animation-play-state, running);content:var(--loading-arc-h1-after-content, "");font-family:var(--loading-arc-h1-after-font-family, "Inconsolata", monospace)}.ran-loading .arc span{display:var(--loading-arc-span-display, none)}.ran-loading .drop{position:var(--loading-drop-position, relative);width:var(--loading-drop-position, 120px);height:var(--loading-drop-position, 120px)}@keyframes fade-in{0%{opacity:var(--loading-drop-keyframes-fade-in-0-opacity, 0)}to{opacity:var(--loading-drop-keyframes-fade-in-100-opacity, 1)}}@keyframes drop{0%{bottom:var(--loading-drop-keyframes-drop-0-bottom, 0px);opacity:var(--loading-drop-keyframes-drop-0-opacity, 1)}80%{opacity:var(--loading-drop-keyframes-drop-80-opacity, 1)}to{opacity:var(--loading-drop-keyframes-drop-100-opacity, 1);bottom:var(--loading-drop-keyframes-drop-100-bottom, -200px)}}@keyframes wave{0%{background-position:var(--loading-drop-keyframes-wave-0-background-position, 0 160px);background-size:var(--loading-drop-keyframes-wave-0-background-size, 170px 300px)}to{background-position:var(--loading-drop-keyframes-wave-100-background-position, 500px -18px);background-size:var(--loading-drop-keyframes-wave-100-background-size, 250px 150px)}}.ran-loading .drop-item{position:var(--loading-drop-item-position, absolute);width:var(--loading-drop-item-width, 100%);height:var(--loading-drop-item-height, 100%);left:var(--loading-drop-item-left, 0);right:var(--loading-drop-item-right, 0);top:var(--loading-drop-item-top, 0);bottom:var(--loading-drop-item-bottom, 0);background:var(--loading-drop-item-background, transparent repeat-x 0 100px/150px 300px url(data:image/png;base64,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));z-index:var(--loading-drop-item-z-index, 2);animation:var(--loading-drop-item-animation, wave 1s ease-out forwards);animation-play-state:var(--loading-drop-item-animation-play-state, running)}.ran-loading .drop-item-bg{text-align:var(--loading-drop-item-text-align, center);line-height:var(--loading-drop-item-line-height, 120px);font-family:var(--loading-drop-item-font-family, sans-serif);color:var(--loading-drop-item-color, #ffffff);font-size:var(--loading-drop-item-font-size, 16px)}.ran-loading .drop-dot{position:var(--loading-drop-dot-position, absolute);top:var(--loading-drop-dot-top, 0);left:var(--loading-drop-dot-left, 0);bottom:var(--loading-drop-dot-bottom, 0);right:var(--loading-drop-dot-right, 0);z-index:var(--loading-drop-dot-z-index, 1);opacity:var(--loading-drop-dot-opacity, 0);animation:var(--loading-drop-dot-animation, fade-in .1s linear .4s forwards);animation-play-state:var(--loading-drop-dot-animation-play-state, running);filter:var(--loading-drop-dot-filter, url(data:image/svg+xml;charset=utf-8;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZlcnNpb249IjEuMSI+CiAgICA8ZGVmcz4KICAgICAgPGZpbHRlciBpZD0icmFuLWxvYWRpbmctZHJvcCI+CiAgICAgICAgPGZlR2F1c3NpYW5CbHVyIGluPSJTb3VyY2VHcmFwaGljIiBzdGREZXZpYXRpb249IjEwIiByZXN1bHQ9ImJsdXIiIC8+CiAgICAgICAgPGZlQ29sb3JNYXRyaXggaW49ImJsdXIiIG1vZGU9Im1hdHJpeCIgdmFsdWVzPSIxIDAgMCAwIDAgIDAgMSAwIDAgMCAgMCAwIDEgMCAwICAwIDAgMCAxOCAtNyIgcmVzdWx0PSJyYW4tbG9hZGluZy1kcm9wIiAvPgogICAgICA8L2ZpbHRlcj4KICAgIDwvZGVmcz4KICA8L3N2Zz4=#ran-loading-drop))}.ran-loading .drop-dot-1{position:var(--loading-drop-dot-1-position, absolute);left:var(--loading-drop-dot-1-left, 0);right:var(--loading-drop-dot-1-right, 0);bottom:var(--loading-drop-dot-1-bottom, 0);margin:var(--loading-drop-dot-1-margin, auto);background-color:var(--loading-drop-dot-1-background-color, #10a7c1);width:var(--loading-drop-dot-1-width, 90px);height:var(--loading-drop-dot-1-height, 16px);bottom:var(--loading-drop-dot-1-bottom, 2px);border-radius:var(--loading-drop-dot-1-border-radius, 0)}.ran-loading .drop-dot-2{width:var(--loading-drop-dot-2-width, 21px);height:var(--loading-drop-dot-2-height, 24px);border-radius:var(--loading-drop-dot-2-border-radius, 50%);position:var(--loading-drop-dot-2-position, absolute);left:var(--loading-drop-dot-2-left, 0);right:var(--loading-drop-dot-2-right, 0);bottom:var(--loading-drop-dot-2-bottom, 0);margin:var(--loading-drop-dot-2-margin, auto);background-color:var(--loading-drop-dot-2-background-color, #10a7c1);animation:var(--loading-drop-dot-2-animation, drop 1.3s cubic-bezier(1, .19, .66, .12) .5s infinite);animation-play-state:var(--loading-drop-dot-2-animation-play-state, running)}.ran-loading .pacman{position:var(--loading-pacman-position, relative)}@keyframes rotate_pacman_half_up{0%{transform:var(--loading-pacman-keyframes-0-transform, rotate(270deg))}50%{transform:var(--loading-pacman-keyframes-50-transform, rotate(360deg))}to{transform:var(--loading-pacman-keyframes-100-transform, rotate(270deg))}}@keyframes pacman-balls{75%{opacity:var(--loading-pacman-keyframes-balls-75-opacity, .7)}to{transform:var(--loading-pacman-keyframes-balls-100-transform, translate(-100px, -6.25px))}}@keyframes rotate_pacman_half_down{0%{transform:var(--loading-pacman-keyframes-balls-100-transform, rotate(90deg))}50%{transform:var(--loading-pacman-keyframes-balls-100-transform, rotate(0deg))}to{transform:var(--loading-pacman-keyframes-balls-100-transform, rotate(90deg))}}.ran-loading .pacman div:nth-child(2){width:var(--loading-pacman-div-nth-child-2-width, 0px);height:var(--loading-pacman-div-nth-child-2-height, 0px);border-right:var(--loading-pacman-div-nth-child-2-border-right, 25px solid transparent);border-top:var(--loading-pacman-div-nth-child-2-border-top, 25px solid #279fcf);border-left:var(--loading-pacman-div-nth-child-2-border-left, 25px solid #279fcf);border-bottom:var(--loading-pacman-div-nth-child-2-border-bottom, 25px solid #279fcf);border-radius:var(--loading-pacman-div-nth-child-2-border-radius, 25px);margin-top:var(--loading-pacman-div-nth-child-2-margin-top, -50px);animation:var(--loading-pacman-div-nth-child-2-animation, rotate_pacman_half_down .5s 0s infinite);animation-play-state:var(--loading-pacman-div-nth-child-2-animation-play-state, running)}.ran-loading .pacman div:nth-child(3){background-color:var(--loading-pacman-div-nth-child-3-background-color, #279fcf);border-radius:var(--loading-pacman-div-nth-child-3-border-radius, 100%);margin:var(--loading-pacman-div-nth-child-3-margin, 2px);width:var(--loading-pacman-div-nth-child-3-width, 10px);height:var(--loading-pacman-div-nth-child-3-height, 10px);position:var(--loading-pacman-div-nth-child-3-position, absolute);transform:var(--loading-pacman-div-nth-child-3-transform, translate(0, -6.25px));top:var(--loading-pacman-div-nth-child-3-top, 25px);left:var(--loading-pacman-div-nth-child-3-left, 100px);animation:var(--loading-pacman-div-nth-child-3-animation, pacman-balls 1s .33s infinite linear);animation-play-state:var(--loading-pacman-div-nth-child-3-animation-play-state, running)}.ran-loading .pacman div:nth-child(4){background-color:var(--loading-pacman-div-nth-child-4-background-color, #279fcf);border-radius:var(--loading-pacman-div-nth-child-4-border-radius, 100%);margin:var(--loading-pacman-div-nth-child-4-margin, 2px);width:var(--loading-pacman-div-nth-child-4-width, 10px);height:var(--loading-pacman-div-nth-child-4-height, 10px);position:var(--loading-pacman-div-nth-child-4-position, absolute);transform:var(--loading-pacman-div-nth-child-4-transform, translate(0, -6.25px));top:var(--loading-pacman-div-nth-child-4-top, 25px);left:var(--loading-pacman-div-nth-child-4-left, 100px);animation:var(--loading-pacman-div-nth-child-4-animation, pacman-balls 1s .66s infinite linear);animation-play-state:var(--loading-pacman-div-nth-child-4-animation-play-state, running)}.ran-loading .pacman div:nth-child(5){background-color:var(--loading-pacman-div-nth-child-5-background-color, #279fcf);border-radius:var(--loading-pacman-div-nth-child-5-border-radius, 100%);margin:var(--loading-pacman-div-nth-child-5-margin, 2px);width:var(--loading-pacman-div-nth-child-5-width, 10px);height:var(--loading-pacman-div-nth-child-5-height, 10px);position:var(--loading-pacman-div-nth-child-5-position, absolute);transform:var(--loading-pacman-div-nth-child-5-transform, translate(0, -6.25px));top:var(--loading-pacman-div-nth-child-5-top, 25px);left:var(--loading-pacman-div-nth-child-5-left, 100px);animation:var(--loading-pacman-div-nth-child-5-animation, pacman-balls 1s .99s infinite linear);animation-play-state:var(--loading-pacman-div-nth-child-5-animation-play-state, running)}.ran-loading .pacman div:first-of-type{width:var(--loading-pacman-div-first-of-type-width, 0px);height:var(--loading-pacman-div-first-of-type-height, 0px);border-right:var(--loading-pacman-div-first-of-type-border-right, 25px solid transparent);border-top:var(--loading-pacman-div-first-of-type-border-top, 25px solid #279fcf);border-left:var(--loading-pacman-div-first-of-type-border-left, 25px solid #279fcf);border-bottom:var(--loading-pacman-div-first-of-type-border-bottom, 25px solid #279fcf);border-radius:var(--loading-pacman-div-first-of-type-border-radius, 25px);animation:var(--loading-pacman-div-first-of-type-animation, rotate_pacman_half_up .5s 0s infinite);animation-play-state:var(--loading-pacman-div-first-of-type-animation-play-state, running)}`
Oe(
  `r-loading`,
  class extends ke {
    contain
    _shadowDom
    static get observedAttributes() {
      return [`name`, `sheet`]
    }
    constructor() {
      ;(super(), (this._shadowDom = $e(this, Sn)))
      let e = et(this._shadowDom, `.ran-loading`, () => k().class(`ran-loading`).build())
      this.contain = e
    }
    get name() {
      return D(this, `name`) || `circle`
    }
    set name(e) {
      tt(this, `name`, e)
    }
    get sheet() {
      return D(this, `sheet`)
    }
    set sheet(e) {
      tt(this, `sheet`, e)
    }
    handlerExternalCss = () => {
      nt(this, this._shadowDom, `sheet`, null, this.sheet)
    }
    rotateLoading = () => {
      let e = k().class(`rotate`).part(`rotate`).build()
      this.contain.appendChild(e)
    }
    stretchLoading = () => {
      let e = k()
        .class(`stretch`)
        .part(`stretch`)
        .children(...[, , , , ,].fill(1).map((e, t) => k().class(`rect${t + 1}`)))
        .build()
      this.contain.appendChild(e)
    }
    doubleBounceLoading = () => {
      let e = k()
        .class(`double-bounce`)
        .part(`double-bounce`)
        .children(...[, ,].fill(1).map((e, t) => k().class(`double-bounce${t + 1}`)))
        .build()
      this.contain.appendChild(e)
    }
    cubeLoading = () => {
      let e = k()
        .class(`cube`)
        .part(`cube`)
        .children(...[, ,].fill(1).map((e, t) => k().class(`cube${t + 1}`)))
        .build()
      this.contain.appendChild(e)
    }
    dotLoading = () => {
      let e = k()
        .class(`dot`)
        .part(`dot`)
        .children(...[, ,].fill(1).map((e, t) => k().class(`dot${t + 1}`)))
        .build()
      this.contain.appendChild(e)
    }
    tripleBounceLoading = () => {
      let e = k()
        .class(`triple-bounce`)
        .part(`triple-bounce`)
        .children(...[, , ,].fill(1).map((e, t) => k().class(`triple-bounce${t + 1}`)))
        .build()
      this.contain.appendChild(e)
    }
    scaleOutLoading = () => {
      let e = k().class(`scale-out`).part(`scale-out`).build()
      this.contain.appendChild(e)
    }
    circleLoading = () => {
      let e = k().class(`circle`).part(`circle`).build()
      ;([, , ,]
        .fill(1)
        .map(() => [, , , ,].fill(1))
        .forEach((t, n) => {
          let r = k()
            .class(`circle-container container${n + 1}`)
            .children(...t.map((e, t) => k().class(`circle${t + 1}`)))
            .build()
          e.appendChild(r)
        }),
        this.contain.appendChild(e))
    }
    circleLineLoading = () => {
      let e = k()
        .class(`circle-line`)
        .part(`circle-line`)
        .children(k().class(`circle-line-border`).children(k().class(`circle-line-core`)))
        .build()
      this.contain.appendChild(e)
    }
    squareLoading = () => {
      let e = k()
        .class(`square`)
        .part(`square`)
        .children(
          k().class(`square-box1`).children(k().class(`square-core`)),
          k().class(`square-box2`).children(k().class(`square-core`))
        )
        .build()
      this.contain.appendChild(e)
    }
    pulseLoading = () => {
      let e = k()
        .class(`pulse`)
        .part(`pulse`)
        .children(...[, , ,].fill(1).map((e, t) => k().class(`pulse-bubble pulse-bubble-${t + 1}`)))
        .build()
      this.contain.appendChild(e)
    }
    solarLoading = () => {
      let e = k()
        .class(`solar`)
        .part(`solar`)
        .children(
          k()
            .class(`earth-orbit orbit`)
            .children(
              k().class(`planet earth`),
              k()
                .class(`venus-orbit orbit`)
                .children(
                  k().class(`planet venus`),
                  k()
                    .class(`mercury-orbit orbit`)
                    .children(k().class(`planet mercury`), k().class(`sun`).part(`sun`))
                )
            )
        )
        .build()
      this.contain.appendChild(e)
    }
    cubeFoldLoading = () => {
      let e = k()
        .class(`cube-fold`)
        .part(`cube-fold`)
        .children(
          ...[, , , ,].fill(1).map((e, t) => k().class(`cube-fold-item cube-fold-item-${t + 1}`))
        )
        .build()
      this.contain.appendChild(e)
    }
    circleFoldLoading = () => {
      let e = k()
        .class(`circle-fold`)
        .part(`circle-fold`)
        .children(
          ...Array(12)
            .fill(1)
            .map((e, t) => k().class(`circle-fold-item circle-fold-item-${t + 1}`))
        )
        .build()
      this.contain.appendChild(e)
    }
    cubeGridLoading = () => {
      let e = k()
        .class(`cube-grid`)
        .part(`cube-grid`)
        .children(
          ...Array(9)
            .fill(1)
            .map((e, t) => k().class(`cube-grid-item cube-grid-item-${t + 1}`))
        )
        .build()
      this.contain.appendChild(e)
    }
    circleTurnLoading = () => {
      let e = k().class(`circle-turn`).part(`circle-turn`).build()
      this.contain.appendChild(e)
    }
    circleRotateLoading = () => {
      let e = k()
        .class(`circle-rotate`)
        .part(`circle-rotate`)
        .children(k().class(`circle-rotate-outer`), k().class(`circle-rotate-inner`))
        .build()
      this.contain.appendChild(e)
    }
    circleSpinLoading = () => {
      let e = k()
        .class(`circle-spin`)
        .part(`circle-spin`)
        .children(k().class(`circle-spin-outer`), k().class(`circle-spin-inner`))
        .build()
      this.contain.appendChild(e)
    }
    dotBarLoading = () => {
      let e = k()
        .class(`dot-bar`)
        .part(`dot-bar`)
        .children(
          ...[, , , , ,].fill(1).map((e, t) => k().class(`dot-bar-item dot-bar-item-${t + 1}`))
        )
        .build()
      this.contain.appendChild(e)
    }
    dotCircleLoading = () => {
      let e = k()
        .class(`dot-circle`)
        .part(`dot-circle`)
        .children(
          ...[, , , , ,]
            .fill(1)
            .map((e, t) => k().class(`dot-circle-item dot-circle-item-${t + 1}`))
        )
        .build()
      this.contain.appendChild(e)
    }
    lineLoading = () => {
      let e = k()
        .class(`line`)
        .part(`line`)
        .children(...[, , ,].fill(1).map(() => k().class(`line-item`)))
        .build()
      this.contain.appendChild(e)
    }
    dotPulseLoading = () => {
      let e = k()
        .class(`dot-pulse`)
        .class(`dot-pulse`)
        .children(
          ...[, , , , ,].fill(1).map((e, t) =>
            k()
              .class(`dot-pulse-item`)
              .children(
                k().class(`dot-pulse-item-dot dot-pulse-item-dot-${t + 1}`),
                k().class(`dot-pulse-item-ball dot-pulse-item-ball-${t + 1}`)
              )
          )
        )
        .build()
      this.contain.appendChild(e)
    }
    lineScaleLoading = () => {
      let e = k()
        .class(`line-scale`)
        .part(`line-scale`)
        .children(...[, , , , ,].fill(1).map(() => k().class(`line-scale-item`)))
        .build()
      this.contain.appendChild(e)
    }
    textLoading = () => {
      let e = k()
        .class(`text`)
        .part(`text`)
        .children(
          ...[`L`, `o`, `a`, `d`, `i`, `n`, `g`].map((e) => at().class(`text-item`).text(e))
        )
        .build()
      this.contain.appendChild(e)
    }
    cubeDimLoading = () => {
      let e = k()
        .class(`cube-dim`)
        .part(`cube-dim`)
        .children(
          ...Array(9)
            .fill(1)
            .map(() => k().class(`cube-dim-item`))
        )
        .build()
      this.contain.appendChild(e)
    }
    dotLineLoading = () => {
      let e = k()
        .class(`dot-line`)
        .part(`dot-line`)
        .children(
          ...[, ,]
            .fill(1)
            .map(() => k().class(`dot-line-item`).children(k().class(`dot-line-item-circle`)))
        )
        .build()
      this.contain.appendChild(e)
    }
    arcLoading = () => {
      let e = k()
        .class(`arc`)
        .part(`arc`)
        .children(k().class(`arc-item`), O(`h1`).children(at().text(`LOADING`)))
        .build()
      this.contain.appendChild(e)
    }
    dropLoading = () => {
      let e = k()
        .class(`drop`)
        .part(`drop`)
        .children(
          k()
            .class(`drop-item`)
            .children(
              k().class(`drop-item-bg`).children(at().text(`LOADING`)),
              k().class(`drop-dot`).children(k().class(`drop-dot-1`), k().class(`drop-dot-2`))
            ),
          k().class(`drop-dot`).children(k().class(`drop-dot-1`), k().class(`drop-dot-2`))
        )
        .build()
      this.contain.appendChild(e)
    }
    pacmanLoading = () => {
      let e = k()
        .class(`pacman`)
        .part(`pacman`)
        .children(...[, , , , ,].fill(1).map(() => k()))
        .build()
      this.contain.appendChild(e)
    }
    createLoading = () => {
      this.contain.innerHTML = ``
      let e = {
        stretch: this.stretchLoading,
        rotate: this.rotateLoading,
        'double-bounce': this.doubleBounceLoading,
        cube: this.cubeLoading,
        dot: this.dotLoading,
        'triple-bounce': this.tripleBounceLoading,
        'scale-out': this.scaleOutLoading,
        circle: this.circleLoading,
        'circle-line': this.circleLineLoading,
        square: this.squareLoading,
        pulse: this.pulseLoading,
        solar: this.solarLoading,
        'cube-fold': this.cubeFoldLoading,
        'circle-fold': this.circleFoldLoading,
        'cube-grid': this.cubeGridLoading,
        'circle-turn': this.circleTurnLoading,
        'circle-rotate': this.circleRotateLoading,
        'circle-spin': this.circleSpinLoading,
        'dot-bar': this.dotBarLoading,
        'dot-circle': this.dotCircleLoading,
        line: this.lineLoading,
        'dot-pulse': this.dotPulseLoading,
        'line-scale': this.lineScaleLoading,
        text: this.textLoading,
        'cube-dim': this.cubeDimLoading,
        'dot-line': this.dotLineLoading,
        arc: this.arcLoading,
        drop: this.dropLoading,
        pacman: this.pacmanLoading
      }[this.name]
      e && e()
    }
    connectedCallback() {
      ;(this.handlerExternalCss(), this.createLoading())
    }
    attributeChangedCallback(e, t, n) {
      t !== n && (e === `name` && this.createLoading(), e === `sheet` && this.handlerExternalCss())
    }
  }
)
var Cn = () => {
    let e = document.createElement(`r-loading`)
    ;(e.setAttribute(`name`, `circle`),
      e.setAttribute(`size`, `large`),
      (e.style.cssText = `
    color: #1890ff;
    font-size: 24px;
  `))
    let t = document.createElement(`div`)
    return (
      t.setAttribute(
        `class`,
        `w-full h-full fixed top-0 left-0 bg-black/30 flex items-center justify-center`
      ),
      (t.style.cssText = `
    backdrop-filter: blur(2px);
    z-index: 10000;
  `),
      t.appendChild(e),
      document.body.appendChild(t),
      {
        removeLoading: () => {
          document.body?.contains(t) && document.body?.removeChild(t)
        }
      }
    )
  },
  M = null,
  N = null,
  P = null
function wn(e) {
  ;((M = e.hideControlPanel), (N = e.showControlPanel), (P = e.showMenuGuide))
}
var F = document.createElement(`input`)
;((F.type = `file`),
  (F.accept = `.docx,.xlsx,.pptx,.doc,.xls,.ppt,.csv`),
  F.style.setProperty(`visibility`, `hidden`),
  document.body.appendChild(F))
var Tn = async (e) => {
    try {
      ;(M && M(),
        fe({ fileName: `New_Document` + e, file: void 0 }),
        await vn(),
        await gn(),
        await yn())
      let { fileName: t, file: n } = x()
      ;(await xn({ file: n, fileName: t, isNew: !n }),
        P &&
          setTimeout(() => {
            P()
          }, 1e3))
    } catch (e) {
      throw (console.error(`Error creating new document:`, e), N && N(), e)
    }
  },
  En = () => {
    ;((F.onchange = null),
      (F.value = ``),
      (F.onchange = async (e) => {
        let t = e.target.files?.[0]
        if (((F.onchange = null), t)) {
          let { removeLoading: e } = Cn()
          try {
            ;(M && M(), fe({ fileName: t.name, file: t, url: await u(t) }), await yn())
            let { fileName: e, file: n } = x()
            ;(await xn({ file: n, fileName: e, isNew: !n }),
              (F.value = ``),
              P &&
                setTimeout(() => {
                  P()
                }, 1e3))
          } catch (e) {
            ;(console.error(`Error opening document:`, e), N && N())
          } finally {
            e()
          }
        }
      }),
      F.click())
  },
  Dn = async (e, t, n) => {
    let { removeLoading: r } = Cn()
    try {
      ;(M && M(), console.log(`Fetching document from URL:`, e))
      let r = await fetch(e, n?.fetchOptions)
      if (!r.ok) throw Error(`Failed to fetch document: ${r.status} ${r.statusText}`)
      let i = t
      if (!i) {
        let t = r.headers.get(`Content-Disposition`)
        if (t) {
          let e = t.match(/filename[^;=\n]*=((['"]).*?\2|[^;\n]*)/)
          e && e[1] && (i = e[1].replace(/['"]/g, ``))
        }
        if (!i)
          try {
            ;((i = new URL(e).pathname.split(`/`).pop() || `document`), (i = i.split(`?`)[0]))
          } catch {
            i = `document`
          }
      }
      let a = await r.blob(),
        o = new File([a], i, { type: a.type })
      ;(fe({ fileName: i, file: o, url: await u(o) }), await yn())
      let { fileName: s, file: c } = x()
      ;(await xn({ file: c, fileName: s, isNew: !c, readonly: n?.readonly }),
        P &&
          setTimeout(() => {
            P()
          }, 1e3))
    } catch (e) {
      ;(console.error(`Error opening document from URL:`, e),
        alert(`Failed to open document: ${e instanceof Error ? e.message : `Unknown error`}`),
        N && N())
    } finally {
      r()
    }
  },
  On = [`embed`, `embedded`],
  kn = !1,
  An = `*`,
  jn = !1
function Mn(e) {
  return new URLSearchParams(window.location.search).get(e)
}
function Nn() {
  return window.parent === window
    ? On.some((e) => {
        let t = Mn(e)
        return t === `` || t === `1` || t === `true`
      })
    : !0
}
function Pn(e) {
  return e && e !== `null` ? e : `*`
}
function Fn(e) {
  let t = Mn(`embedOrigin`)
  return t ? e.origin === t : !0
}
function In(e, t = {}, n) {
  jn && window.parent.postMessage({ id: n, type: e, payload: t }, An)
}
function Ln(e) {
  let t = e.fileName || e.name || `document.xlsx`
  if (e.file instanceof File) return e.file
  if (e.blob instanceof Blob)
    return new File([e.blob], t, { type: e.blob.type || e.mimeType || `application/octet-stream` })
  let n = e.buffer || e.arrayBuffer || e.bytes || e.data
  if (n instanceof ArrayBuffer)
    return new File([n], t, { type: e.mimeType || `application/octet-stream` })
  if (n instanceof Uint8Array) {
    let r = n.buffer.slice(n.byteOffset, n.byteOffset + n.byteLength)
    return new File([r], t, { type: e.mimeType || `application/octet-stream` })
  }
  throw Error(`document:open requires url, file, blob, buffer, arrayBuffer, bytes, or data`)
}
async function Rn(e, t = !1) {
  ;(await gn(),
    fe({ fileName: e.name, file: e, url: URL.createObjectURL(e) }),
    await xn({ fileName: e.name, file: e, isNew: !1, readonly: t }))
}
async function zn(e) {
  let t = !!e.readonly
  if (e.url) {
    await Dn(String(e.url), e.fileName, { readonly: t, fetchOptions: e.fetchOptions })
    return
  }
  await Rn(Ln(e), t)
}
async function Bn(e) {
  let t = e.data
  if (!t || typeof t != `object` || !t.type?.startsWith(`document:`) || !Fn(e)) return
  An = Pn(e.origin)
  let n = t.payload || {}
  console.log(`[embed-api] handling:`, t.type, `id:`, t.id)
  try {
    switch (t.type) {
      case `document:open`:
      case `document:open-url`:
      case `document:open-file`:
      case `document:open-buffer`:
        ;(await zn(n), In(`document:opened`, { readonly: mn() }, t.id))
        break
      case `document:set-readonly`:
        ;(pn(!!n.readonly), In(`document:readonly-changed`, { readonly: mn() }, t.id))
        break
      case `document:save`: {
        let e = await hn(n.targetExt || `XLSX`, {
          returnOriginalOnTimeout: !!n.returnOriginalOnTimeout
        })
        In(`document:saved`, { file: e, fileName: e.name, mimeType: e.type, size: e.size }, t.id)
        break
      }
      case `document:get-state`:
        In(`document:state`, { readonly: mn(), hasDocument: !!window.editor }, t.id)
        break
      case `document:execute-command`: {
        let e = document.querySelector(`iframe[name="frameEditor"]`)
        e?.contentWindow && e.contentWindow.postMessage(t, `*`)
        break
      }
      case `document:apply-revision`: {
        console.log(
          `[embed-api] apply-revision: forwarding to inner iframe, oldText:`,
          String(n?.oldText || ``).substring(0, 30)
        )
        let e = document.querySelector(`iframe[name="frameEditor"]`)
        ;(console.log(
          `[embed-api] apply-revision: frameEditor found?`,
          !!e,
          `contentWindow?`,
          !!e?.contentWindow
        ),
          e?.contentWindow &&
            (e.contentWindow.postMessage(t, `*`),
            console.log(`[embed-api] apply-revision: forwarded successfully`)))
        break
      }
      default:
        break
    }
  } catch (e) {
    ;(console.error(`[embed-api] ERROR in handleMessage for type:`, t.type, e),
      In(`document:error`, { message: e instanceof Error ? e.message : String(e) }, t.id))
  }
}
function Vn() {
  kn ||
    ((kn = !0),
    (jn = Nn()),
    jn &&
      (document.body.classList.add(`embed-mode`),
      window.addEventListener(`message`, (e) => {
        Bn(e)
      }),
      window.addEventListener(`load`, () => {
        In(`document:ready`)
      })))
}
var Hn = null,
  Un = null
function Wn(e) {
  ;((Hn = e.hideControlPanel), (Un = e.showMenuGuide))
}
var Gn = [],
  Kn = {
    RENDER_OFFICE: async (e) => {
      if ((Hn && Hn(), Gn.push(e), Gn.length >= e.totalChunks)) {
        let { removeLoading: e } = Cn()
        try {
          let e = await r.decodeFileChunked(Gn)
          ;(fe({ fileName: e.name, file: e, url: await u(e) }), await yn())
          let { fileName: t, file: n } = x()
          ;(await xn({ file: n, fileName: t, isNew: !n }),
            Un &&
              setTimeout(() => {
                Un()
              }, 1e3))
        } catch (e) {
          console.error(`Error rendering office document:`, e)
        } finally {
          ;((Gn = []), e())
        }
      }
    },
    CLOSE_EDITOR: () => {
      ;((Gn = []),
        window.editor &&
          typeof window.editor.destroyEditor == `function` &&
          window.editor.destroyEditor())
    }
  }
function qn() {
  ee.init(Kn)
}
var Jn = `modulepreload`,
  Yn = function (e, t) {
    return new URL(e, t).href
  },
  Xn = {},
  Zn = function (e, t, n) {
    let r = Promise.resolve()
    if (t && t.length > 0) {
      let e = document.getElementsByTagName(`link`),
        i = document.querySelector(`meta[property=csp-nonce]`),
        a = i?.nonce || i?.getAttribute(`nonce`)
      function o(e) {
        return Promise.all(
          e.map((e) =>
            Promise.resolve(e).then(
              (e) => ({ status: `fulfilled`, value: e }),
              (e) => ({ status: `rejected`, reason: e })
            )
          )
        )
      }
      r = o(
        t.map((t) => {
          if (((t = Yn(t, n)), t in Xn)) return
          Xn[t] = !0
          let r = t.endsWith(`.css`),
            i = r ? `[rel="stylesheet"]` : ``
          if (n)
            for (let n = e.length - 1; n >= 0; n--) {
              let i = e[n]
              if (i.href === t && (!r || i.rel === `stylesheet`)) return
            }
          else if (document.querySelector(`link[href="${t}"]${i}`)) return
          let o = document.createElement(`link`)
          if (
            ((o.rel = r ? `stylesheet` : Jn),
            r || (o.as = `script`),
            (o.crossOrigin = ``),
            (o.href = t),
            a && o.setAttribute(`nonce`, a),
            document.head.appendChild(o),
            r)
          )
            return new Promise((e, n) => {
              ;(o.addEventListener(`load`, e),
                o.addEventListener(`error`, () => n(Error(`Unable to preload CSS for ${t}`))))
            })
        })
      )
    }
    function i(e) {
      let t = new Event(`vite:preloadError`, { cancelable: !0 })
      if (((t.payload = e), window.dispatchEvent(t), !t.defaultPrevented)) throw e
    }
    return r.then((t) => {
      for (let e of t || []) e.status === `rejected` && i(e.reason)
      return e().catch(i)
    })
  },
  Qn = () => {
    let e = document.querySelector(`#control-panel-container`),
      t = document.querySelector(`#fab-container`)
    ;(t && (t.style.display = `block`),
      e &&
        ((e.style.pointerEvents = `none`),
        (e.style.opacity = `0`),
        setTimeout(() => {
          e.style.display = `none`
        }, 300)))
  },
  $n = () => {
    let e = document.querySelector(`#control-panel-container`),
      t = document.querySelector(`#fab-container`)
    ;(e &&
      ((e.style.display = `flex`),
      setTimeout(() => {
        e.style.opacity = `1`
      }, 10)),
      t && !window.editor && (t.style.display = `none`))
  },
  er = () => {
    let e = !1,
      t,
      n = () => {
        ;(clearTimeout(t),
          (e = !0),
          (a.style.display = `flex`),
          (a.style.pointerEvents = `auto`),
          setTimeout(() => {
            ;((a.style.opacity = `1`), (a.style.transform = `translateY(0) scale(1)`))
          }, 10))
      },
      r = () => {
        ;((e = !1),
          (a.style.opacity = `0`),
          (a.style.transform = `translateY(10px) scale(0.95)`),
          setTimeout(() => {
            ;((a.style.display = `none`), (a.style.pointerEvents = `none`))
          }, 200))
      },
      i = (e, t, n = !0) =>
        k()
          .class(`fab-menu-item`)
          .on(`mouseenter`, function () {
            this.style.background = `#f5f5f5`
          })
          .on(`mouseleave`, function () {
            this.style.background = `transparent`
          })
          .children(
            st()
              .class(`fab-menu-button`)
              .text(e)
              .on(`click`, async () => {
                r()
                let e = null
                n && (e = Cn().removeLoading)
                try {
                  ;(await new Promise((e) => setTimeout(e, 100)), await t())
                } catch (e) {
                  ;(console.error(`Error in menu button action:`, e), $n())
                } finally {
                  e && e()
                }
              })
              .build()
          )
          .build(),
      a = k()
        .id(`fab-menu`)
        .class(`fab-menu`)
        .children(
          i(
            C(`uploadDocument`),
            () => {
              En()
            },
            !1
          ),
          i(C(`newWord`), async () => {
            await Tn(`.docx`)
          }),
          i(C(`newExcel`), async () => {
            await Tn(`.xlsx`)
          }),
          i(C(`newPowerPoint`), async () => {
            await Tn(`.pptx`)
          }),
          i(
            C(`agentTitle`),
            async () => {
              if (document.querySelector(`.agent-panel`)) return
              let { createAgentPanel: e } = await Zn(
                async () => {
                  let { createAgentPanel: e } = await import(`./agent-plugin-BpTYAMKY.js`)
                  return { createAgentPanel: e }
                },
                __vite__mapDeps([0, 1]),
                import.meta.url
              )
              e()
            },
            !1
          )
        )
        .on(`mouseenter`, () => {
          ;(clearTimeout(t), e || n())
        })
        .on(`mouseleave`, () => {
          t = setTimeout(() => {
            r()
          }, 200)
        })
        .build(),
      o = st()
        .id(`fab-button`)
        .class(`fab-button`)
        .text(C(`menu`))
        .on(`mouseenter`, () => {
          n()
        })
        .on(`mouseleave`, (e) => {
          let n = e.relatedTarget
          ;(n && (n === a || a.contains(n))) ||
            (t = setTimeout(() => {
              r()
            }, 200))
        })
        .build(),
      s = k().id(`fab-container`).class(`fab-container`).children(a, o).build()
    return (document.body.appendChild(s), s)
  },
  tr = null,
  nr = `menu-guide-dismissed`,
  rr = () => {
    if (oe(nr) === `true` || tr) return
    let e = document.querySelector(`#fab-button`)
    if (!e) return
    let t = (e = !1) => {
        ;(e && ae(nr, `true`),
          n.parentNode &&
            ((n.style.animation = `guideFadeOut 0.3s ease`),
            setTimeout(() => {
              ;(n.parentNode && n.parentNode.removeChild(n), (tr = null))
            }, 300)))
      },
      n = k()
        .id(`menu-guide`)
        .class(`menu-guide`)
        .children(
          k().class(`menu-guide-arrow`).build(),
          k().class(`menu-guide-text`).text(C(`menuGuide`)).build(),
          st()
            .class(`menu-guide-close`)
            .text(`×`)
            .on(`mouseenter`, function () {
              this.style.color = `#333`
            })
            .on(`mouseleave`, function () {
              this.style.color = `#999`
            })
            .on(`click`, (e) => {
              ;(e.stopPropagation(), t(!0))
            })
            .build()
        )
        .build()
    ;(document.body.appendChild(n),
      (tr = n),
      setTimeout(() => {
        tr === n && t(!1)
      }, 5e3),
      e.addEventListener(
        `mouseenter`,
        () => {
          tr === n && t(!1)
        },
        { once: !0 }
      ))
  },
  ir = () => {
    let e = (e, t, n) =>
        O(`r-button`)
          .id(e)
          .class(`control-panel-button`)
          .text(t)
          .attr(`variant`, `text`)
          .attr(`type`, `text`)
          .on(`mouseenter`, function () {
            ;((this.style.color = `#667eea`), (this.style.transform = `scale(1.05)`))
          })
          .on(`mouseleave`, function () {
            ;((this.style.color = `#333`), (this.style.transform = `scale(1)`))
          })
          .on(`click`, n)
          .build(),
      t = (t, n, r) =>
        e(t, n, async () => {
          Qn()
          let { removeLoading: e } = Cn()
          try {
            await Tn(r)
          } catch (e) {
            ;(console.error(`Error creating new document (${r}):`, e), $n())
          } finally {
            e()
          }
        }),
      n = k()
        .class(`control-panel-button-group`)
        .children(
          e(`upload-button`, C(`uploadDocument`), () => {
            En()
          }),
          t(`new-word-button`, C(`newWord`), `.docx`),
          t(`new-excel-button`, C(`newExcel`), `.xlsx`),
          t(`new-pptx-button`, C(`newPowerPoint`), `.pptx`)
        )
        .build(),
      r = k().id(`control-panel-container`).class(`control-panel-container`).children(n).build()
    document.body.appendChild(r)
  },
  ar = `.remove-wap-active-focus{outline:0;-webkit-tap-highlight-color:transparent}.remove-wap-active-focus:active,.remove-wap-active-focus:focus{outline:0;-webkit-tap-highlight-color:transparent}:host{box-sizing:var(--ran-btn-box-sizing, border-box);position:var(--ran-btn-position, relative);display:var(--ran-btn-display, inline-flex);background-image:var(--ran-btn-background-image, none);box-shadow:var(--ran-btn-box-shadow, var(--ran-skin-raised-shadow, 0 2px #00000004));cursor:var(--ran-btn-cursor, pointer);-webkit-user-select:var(--ran-btn-user-select, none);user-select:var(--ran-btn-user-select, none);touch-action:var(--ran-btn-touch-action, manipulation);overflow:var(--ran-btn-overflow, hidden);pointer-events:var(--ran-btn-pointer-events, auto)}:host .ran-btn{box-sizing:var(--ran-btn-contain-box-sizing, border-box);position:var(--ran-btn-contain-position, relative);display:var(--ran-btn-contain-display, block);background-image:var(--ran-btn-contain-background-image, none);cursor:var(--ran-btn-contain-cursor, pointer);transition:var(--ran-btn-contain-transition, all var(--ran-motion-duration-base, .2s) cubic-bezier(.645, .045, .355, 1));-webkit-user-select:var(--ran-btn-contain-user-select, none);user-select:var(--ran-btn-contain-user-select, none);touch-action:var(--ran-btn-contain-touch-action, manipulation);background:var(--ran-btn-contain-background, var(--ran-color-bg-elevated, #fff))}:host,:host(:active),:host(:focus){outline:0;-webkit-tap-highlight-color:transparent}:host .ran-btn,:host(:active) .ran-btn,:host(:focus) .ran-btn{outline:var(--ran-btn-contain-outline, 0)}:host(:focus-visible){outline:var(--ran-btn-focus-outline, 2px solid var(--ran-color-primary));outline-offset:var(--ran-btn-focus-outline-offset, 2px)}:host([type="primary"]) .ran-btn-content{background-color:var(--ran-btn-content-background-color, var(--ran-color-primary, #1890ff));background-image:var(--ran-btn-content-background-image, none);border-color:var(--ran-btn-content-border-color, var(--ran-color-primary, #1890ff));color:var(--ran-btn-content-color, #fff)}:host([type="primary"]:not([disabled])) .ran-btn:after{background-image:var(--ran-btn-after-background-image, radial-gradient(circle, #fff 10%, transparent 10.01%))}:host([type="primary"]:not([disabled]):active) .ran-btn-content{background-color:var(--ran-btn-content-active-background-color, var(--ran-color-primary-active, #005ff2));border-color:var(--ran-btn-content-active-border-color, var(--ran-color-primary-active, #005ff2))}@media(min-width:1024px){:host(:not([disabled]):hover) .ran-btn-content{border-color:var(--ran-btn-content-hover-border-color, var(--ran-color-primary, #1890ff));color:var(--ran-btn-content-hover-color, var(--ran-color-primary, #1890ff))}:host([type="primary"]:not([disabled]):hover) .ran-btn-content{background-color:var(--ran-btn-content-hover-background-color, var(--ran-color-primary-hover, #0059ec));border-color:var(--ran-btn-content-hover-border-color, var(--ran-color-primary-hover, #0059ec));color:var(--ran-btn-content-hover-color, #fff)}:host([type="warning"]:not([disabled]):hover) .ran-btn-content{border-color:var(--ran-btn-content-warning-border-color, var(--ran-color-danger, #ff4d4f));background-color:var(--ran-btn-content-warning-background-color, var(--ran-color-danger, #ff4d4f));color:var(--ran-btn-content-warning-color, #fff)}}:host([type="warning"]) .ran-btn-content{border-color:var(--ran-btn-content-warning-border-color, var(--ran-color-danger, #ff4d4f));background-color:var(--ran-btn-content-warning-background-color, var(--ran-color-danger, #ff4d4f));background-image:var(--ran-btn-content-background-image, none);color:var(--ran-btn-content-warning-color, #fff)}:host([type="warning"]:not([disabled])) .ran-btn:after{background-image:var(--ran-btn-after-background-image, radial-gradient(circle, #fff 10%, transparent 10.01%))}:host([type="text"]) .ran-btn-content{border:var(--ran-btn-content-text-border, none)}:host([disabled]){cursor:var(--ran-btn-disabled-cursor, not-allowed);pointer-events:var(--ran-btn-disabled-pointer-events, all);opacity:var(--ran-btn-disabled-opacity, .6)}:host([disabled]) .ran-btn{cursor:var(--ran-btn-disabled-container-cursor, not-allowed);pointer-events:var(--ran-btn-disabled-container-pointer-events, all);opacity:var(--ran-btn-disabled-container-opacity, .6)}:host(:not([disabled]):active) .ran-btn:after{transform:var(--ran-btn-after-transform, translate(-50%, -50%) scale(0));opacity:var(--ran-btn-after-opacity, .3);transition:var(--ran-btn-after-transition, 0s)}@media(min-width:1024px){:host(:not([disabled],[effect])) .ran-btn:after{content:"";display:block;position:absolute;width:100%;height:100%;left:var(--ran-x, 0);top:var(--ran-y, 0);pointer-events:none;background-image:radial-gradient(circle,var(--ran-color-primary, #1890ff) 10%,transparent 10.01%);background-repeat:no-repeat;background-position:50%;transform:translate(-50%,-50%) scale(10);opacity:0;transition:transform .3s,opacity .8s}}:host .slot{display:var(--ran-btn-slot-display, block)}.ran-btn-content{display:var(--ran-btn-content-display, flex);justify-content:var(--ran-btn-content-display, space-between);align-items:var(--ran-btn-content-align-items, center);padding:var(--ran-btn-content-padding, 4px 15px);border:var(--ran-btn-content-border, 1px solid transparent);border-image-source:var(--ran-btn-content-border-image-source, none);border-image-slice:var(--ran-btn-content-border-image-slice, 8);border-image-width:var(--ran-btn-content-border-image-width, 4px);border-image-outset:0;border-image-repeat:stretch;border-radius:var(--ran-btn-content-border-radius, var(--ran-radius-sm, 6px));border-color:var(--ran-btn-content-border-color, var(--ran-color-border, #d9d9d9));color:var(--ran-btn-content-color, var(--ran-color-text, #000000d9));line-height:var(--ran-btn-content-line-height, 22px);font-size:var(--ran-btn-content-font-size, 14px);font-weight:var(--ran-btn-content-font-weight, 400);font-family:var(--ran-btn-content-font-family, var(--ran-skin-font-family, inherit));white-space:var(--ran-btn-content-white-space, nowrap);text-align:var(--ran-btn-content-text-align, center);box-sizing:var(--ran-btn-content-box-sizing, border-box)}.ran-btn-content .icon{margin-right:var(--ran-btn-icon-margin-right, 2px)}`
Oe(
  `r-button`,
  class extends ke {
    _btn
    _btnContent
    _iconElement
    _slot
    _shadowDom
    _events = new dt()
    debounceTimeId
    static get observedAttributes() {
      return [`disabled`, `icon`, `effect`, `iconSize`, `type`, `sheet`]
    }
    constructor() {
      ;(super(), (this._shadowDom = $e(this, ar)))
      let e = et(this._shadowDom, `.ran-btn`, () =>
        k()
          .class(`ran-btn`)
          .attr(`part`, `button`)
          .role(`button`)
          .tabIndex(0)
          .children(
            k().class(`ran-btn-content`).attr(`part`, `content`).children(ot().class(`slot`))
          )
          .build()
      )
      ;((this._btn = e),
        (this._btnContent = e.querySelector(`.ran-btn-content`)),
        (this._slot = e.querySelector(`slot`)))
    }
    get sheet() {
      return this.getAttribute(`sheet`) || ``
    }
    set sheet(e) {
      ;(this.setAttribute(`sheet`, e || ``), this.handlerExternalCss())
    }
    get disabled() {
      return Ke(this)
    }
    set disabled(e) {
      !e || e === `false`
        ? (this.removeAttribute(`disabled`), this.removeAttribute(`aria-disabled`))
        : (this.setAttribute(`disabled`, ``), this.setAttribute(`aria-disabled`, `true`))
    }
    get iconSize() {
      return this.getAttribute(`iconSize`) || ``
    }
    set iconSize(e) {
      !e || e === `false`
        ? this.removeAttribute(`iconSize`)
        : (this.setAttribute(`iconSize`, e), this.setIcon())
    }
    get icon() {
      return this.getAttribute(`icon`) || ``
    }
    set icon(e) {
      !e || e === `false`
        ? this.removeAttribute(`icon`)
        : (this.setAttribute(`icon`, e), this.setIcon())
    }
    get effect() {
      return this.getAttribute(`effect`) || ``
    }
    set effect(e) {
      Ge.includes(e) || !e ? this.removeAttribute(`effect`) : this.setAttribute(`effect`, e)
    }
    get type() {
      return this.getAttribute(`type`) || ``
    }
    set type(e) {
      e ? this.setAttribute(`type`, e) : this.removeAttribute(`type`)
    }
    setIcon = () => {
      if (typeof document > `u` || !this._slot) return
      let e = this.icon
      if (!e) {
        this._iconElement &&= (this._iconElement.remove(), void 0)
        return
      }
      if (this._iconElement) this._iconElement.setAttribute(`name`, e)
      else {
        let t = this._shadowDom.querySelector(`r-icon`)
        ;(t ||
          ((t = O(`r-icon`).attr(`color`, `currentColor`).class(`icon`).build()),
          this._slot.insertAdjacentElement(`beforebegin`, t)),
          (this._iconElement = t),
          this._iconElement.setAttribute(`name`, e))
      }
      let { width: t, height: n } = this._slot.getBoundingClientRect(),
        r = Math.min(t, n) || 16,
        i = this.iconSize || `${r > 5 ? r - 5 : r}`
      this._iconElement.setAttribute(`size`, String(i))
    }
    mousedown = (e) => {
      if (Ne() === `pc` && !this.disabled) {
        this.debounceMouseEvent()
        let { left: t, top: n } = this.getBoundingClientRect()
        ;(this._btn.style.setProperty(`--ran-x`, `${e.clientX - t}px`),
          this._btn.style.setProperty(`--ran-y`, `${e.clientY - n}px`))
      }
    }
    mouseup = () => {
      Ne() === `pc` &&
        (this.debounceTimeId ||= setTimeout(() => {
          ;(this._btn.style.removeProperty(`--ran-x`),
            this._btn.style.removeProperty(`--ran-y`),
            this.debounceMouseEvent())
        }, 600))
    }
    keydown = (e) => {
      Ke(this) || ((e.key === `Enter` || e.key === ` `) && (e.preventDefault(), this.click()))
    }
    debounceMouseEvent = () => {
      this.debounceTimeId &&= (clearTimeout(this.debounceTimeId), void 0)
    }
    handlerExternalCss = () => {
      nt(this, this._shadowDom, `sheet`, null, this.sheet)
    }
    syncA11yState = () => {
      let e = Ke(this)
      ;(this._btn.setAttribute(`aria-disabled`, e ? `true` : `false`),
        (this._btn.tabIndex = e ? -1 : 0),
        e
          ? (this.setAttribute(`aria-disabled`, `true`),
            this._btnContent.setAttribute(`disabled`, `true`))
          : (this.removeAttribute(`aria-disabled`), this._btnContent.removeAttribute(`disabled`)))
    }
    connectedCallback() {
      ;(this.handlerExternalCss(),
        this.setIcon(),
        this.syncA11yState(),
        this._events
          .on(this._btn, `mousedown`, this.mousedown)
          .on(this._btn, `mouseup`, this.mouseup)
          .on(this._btn, `keydown`, this.keydown))
    }
    disconnectedCallback() {
      ;(this.debounceMouseEvent(), this._events.abort())
    }
    attributeChangedCallback(e, t, n) {
      t !== n &&
        (e === `disabled` && this._btnContent && this.syncA11yState(),
        (e === `icon` || e === `iconSize`) && this.setIcon(),
        e === `sheet` && this.handlerExternalCss())
    }
  }
)
var or = globalThis,
  sr =
    or.ShadowRoot &&
    (or.ShadyCSS === void 0 || or.ShadyCSS.nativeShadow) &&
    `adoptedStyleSheets` in Document.prototype &&
    `replace` in CSSStyleSheet.prototype,
  cr = Symbol(),
  lr = new WeakMap(),
  ur = class {
    constructor(e, t, n) {
      if (((this._$cssResult$ = !0), n !== cr))
        throw Error('CSSResult is not constructable. Use `unsafeCSS` or `css` instead.')
      ;((this.cssText = e), (this.t = t))
    }
    get styleSheet() {
      let e = this.o,
        t = this.t
      if (sr && e === void 0) {
        let n = t !== void 0 && t.length === 1
        ;(n && (e = lr.get(t)),
          e === void 0 &&
            ((this.o = e = new CSSStyleSheet()).replaceSync(this.cssText), n && lr.set(t, e)))
      }
      return e
    }
    toString() {
      return this.cssText
    }
  },
  dr = (e) => new ur(typeof e == `string` ? e : e + ``, void 0, cr),
  fr = (e, ...t) =>
    new ur(
      e.length === 1
        ? e[0]
        : t.reduce(
            (t, n, r) =>
              t +
              ((e) => {
                if (!0 === e._$cssResult$) return e.cssText
                if (typeof e == `number`) return e
                throw Error(
                  `Value passed to 'css' function must be a 'css' function result: ` +
                    e +
                    `. Use 'unsafeCSS' to pass non-literal values, but take care to ensure page security.`
                )
              })(n) +
              e[r + 1],
            e[0]
          ),
      e,
      cr
    ),
  pr = (e, t) => {
    if (sr) e.adoptedStyleSheets = t.map((e) => (e instanceof CSSStyleSheet ? e : e.styleSheet))
    else
      for (let n of t) {
        let t = document.createElement(`style`),
          r = or.litNonce
        ;(r !== void 0 && t.setAttribute(`nonce`, r), (t.textContent = n.cssText), e.appendChild(t))
      }
  },
  mr = sr
    ? (e) => e
    : (e) =>
        e instanceof CSSStyleSheet
          ? ((e) => {
              let t = ``
              for (let n of e.cssRules) t += n.cssText
              return dr(t)
            })(e)
          : e,
  {
    is: hr,
    defineProperty: gr,
    getOwnPropertyDescriptor: _r,
    getOwnPropertyNames: vr,
    getOwnPropertySymbols: yr,
    getPrototypeOf: br
  } = Object,
  xr = globalThis,
  Sr = xr.trustedTypes,
  Cr = Sr ? Sr.emptyScript : ``,
  wr = xr.reactiveElementPolyfillSupport,
  Tr = (e, t) => e,
  Er = {
    toAttribute(e, t) {
      switch (t) {
        case Boolean:
          e = e ? Cr : null
          break
        case Object:
        case Array:
          e = e == null ? e : JSON.stringify(e)
      }
      return e
    },
    fromAttribute(e, t) {
      let n = e
      switch (t) {
        case Boolean:
          n = e !== null
          break
        case Number:
          n = e === null ? null : Number(e)
          break
        case Object:
        case Array:
          try {
            n = JSON.parse(e)
          } catch {
            n = null
          }
      }
      return n
    }
  },
  Dr = (e, t) => !hr(e, t),
  Or = { attribute: !0, type: String, converter: Er, reflect: !1, useDefault: !1, hasChanged: Dr }
;((Symbol.metadata ??= Symbol(`metadata`)), (xr.litPropertyMetadata ??= new WeakMap()))
var kr = class extends HTMLElement {
  static addInitializer(e) {
    ;(this._$Ei(), (this.l ??= []).push(e))
  }
  static get observedAttributes() {
    return (this.finalize(), this._$Eh && [...this._$Eh.keys()])
  }
  static createProperty(e, t = Or) {
    if (
      (t.state && (t.attribute = !1),
      this._$Ei(),
      this.prototype.hasOwnProperty(e) && ((t = Object.create(t)).wrapped = !0),
      this.elementProperties.set(e, t),
      !t.noAccessor)
    ) {
      let n = Symbol(),
        r = this.getPropertyDescriptor(e, n, t)
      r !== void 0 && gr(this.prototype, e, r)
    }
  }
  static getPropertyDescriptor(e, t, n) {
    let { get: r, set: i } = _r(this.prototype, e) ?? {
      get() {
        return this[t]
      },
      set(e) {
        this[t] = e
      }
    }
    return {
      get: r,
      set(t) {
        let a = r?.call(this)
        ;(i?.call(this, t), this.requestUpdate(e, a, n))
      },
      configurable: !0,
      enumerable: !0
    }
  }
  static getPropertyOptions(e) {
    return this.elementProperties.get(e) ?? Or
  }
  static _$Ei() {
    if (this.hasOwnProperty(Tr(`elementProperties`))) return
    let e = br(this)
    ;(e.finalize(),
      e.l !== void 0 && (this.l = [...e.l]),
      (this.elementProperties = new Map(e.elementProperties)))
  }
  static finalize() {
    if (this.hasOwnProperty(Tr(`finalized`))) return
    if (((this.finalized = !0), this._$Ei(), this.hasOwnProperty(Tr(`properties`)))) {
      let e = this.properties,
        t = [...vr(e), ...yr(e)]
      for (let n of t) this.createProperty(n, e[n])
    }
    let e = this[Symbol.metadata]
    if (e !== null) {
      let t = litPropertyMetadata.get(e)
      if (t !== void 0) for (let [e, n] of t) this.elementProperties.set(e, n)
    }
    this._$Eh = new Map()
    for (let [e, t] of this.elementProperties) {
      let n = this._$Eu(e, t)
      n !== void 0 && this._$Eh.set(n, e)
    }
    this.elementStyles = this.finalizeStyles(this.styles)
  }
  static finalizeStyles(e) {
    let t = []
    if (Array.isArray(e)) {
      let n = new Set(e.flat(1 / 0).reverse())
      for (let e of n) t.unshift(mr(e))
    } else e !== void 0 && t.push(mr(e))
    return t
  }
  static _$Eu(e, t) {
    let n = t.attribute
    return !1 === n
      ? void 0
      : typeof n == `string`
        ? n
        : typeof e == `string`
          ? e.toLowerCase()
          : void 0
  }
  constructor() {
    ;(super(),
      (this._$Ep = void 0),
      (this.isUpdatePending = !1),
      (this.hasUpdated = !1),
      (this._$Em = null),
      this._$Ev())
  }
  _$Ev() {
    ;((this._$ES = new Promise((e) => (this.enableUpdating = e))),
      (this._$AL = new Map()),
      this._$E_(),
      this.requestUpdate(),
      this.constructor.l?.forEach((e) => e(this)))
  }
  addController(e) {
    ;((this._$EO ??= new Set()).add(e),
      this.renderRoot !== void 0 && this.isConnected && e.hostConnected?.())
  }
  removeController(e) {
    this._$EO?.delete(e)
  }
  _$E_() {
    let e = new Map(),
      t = this.constructor.elementProperties
    for (let n of t.keys()) this.hasOwnProperty(n) && (e.set(n, this[n]), delete this[n])
    e.size > 0 && (this._$Ep = e)
  }
  createRenderRoot() {
    let e = this.shadowRoot ?? this.attachShadow(this.constructor.shadowRootOptions)
    return (pr(e, this.constructor.elementStyles), e)
  }
  connectedCallback() {
    ;((this.renderRoot ??= this.createRenderRoot()),
      this.enableUpdating(!0),
      this._$EO?.forEach((e) => e.hostConnected?.()))
  }
  enableUpdating(e) {}
  disconnectedCallback() {
    this._$EO?.forEach((e) => e.hostDisconnected?.())
  }
  attributeChangedCallback(e, t, n) {
    this._$AK(e, n)
  }
  _$ET(e, t) {
    let n = this.constructor.elementProperties.get(e),
      r = this.constructor._$Eu(e, n)
    if (r !== void 0 && !0 === n.reflect) {
      let i = (n.converter?.toAttribute === void 0 ? Er : n.converter).toAttribute(t, n.type)
      ;((this._$Em = e),
        i == null ? this.removeAttribute(r) : this.setAttribute(r, i),
        (this._$Em = null))
    }
  }
  _$AK(e, t) {
    let n = this.constructor,
      r = n._$Eh.get(e)
    if (r !== void 0 && this._$Em !== r) {
      let e = n.getPropertyOptions(r),
        i =
          typeof e.converter == `function`
            ? { fromAttribute: e.converter }
            : e.converter?.fromAttribute === void 0
              ? Er
              : e.converter
      this._$Em = r
      let a = i.fromAttribute(t, e.type)
      ;((this[r] = a ?? this._$Ej?.get(r) ?? a), (this._$Em = null))
    }
  }
  requestUpdate(e, t, n, r = !1, i) {
    if (e !== void 0) {
      let a = this.constructor
      if (
        (!1 === r && (i = this[e]),
        (n ??= a.getPropertyOptions(e)),
        !(
          (n.hasChanged ?? Dr)(i, t) ||
          (n.useDefault && n.reflect && i === this._$Ej?.get(e) && !this.hasAttribute(a._$Eu(e, n)))
        ))
      )
        return
      this.C(e, t, n)
    }
    !1 === this.isUpdatePending && (this._$ES = this._$EP())
  }
  C(e, t, { useDefault: n, reflect: r, wrapped: i }, a) {
    ;(n &&
      !(this._$Ej ??= new Map()).has(e) &&
      (this._$Ej.set(e, a ?? t ?? this[e]), !0 !== i || a !== void 0)) ||
      (this._$AL.has(e) || (this.hasUpdated || n || (t = void 0), this._$AL.set(e, t)),
      !0 === r && this._$Em !== e && (this._$Eq ??= new Set()).add(e))
  }
  async _$EP() {
    this.isUpdatePending = !0
    try {
      await this._$ES
    } catch (e) {
      Promise.reject(e)
    }
    let e = this.scheduleUpdate()
    return (e != null && (await e), !this.isUpdatePending)
  }
  scheduleUpdate() {
    return this.performUpdate()
  }
  performUpdate() {
    if (!this.isUpdatePending) return
    if (!this.hasUpdated) {
      if (((this.renderRoot ??= this.createRenderRoot()), this._$Ep)) {
        for (let [e, t] of this._$Ep) this[e] = t
        this._$Ep = void 0
      }
      let e = this.constructor.elementProperties
      if (e.size > 0)
        for (let [t, n] of e) {
          let { wrapped: e } = n,
            r = this[t]
          !0 !== e || this._$AL.has(t) || r === void 0 || this.C(t, void 0, n, r)
        }
    }
    let e = !1,
      t = this._$AL
    try {
      ;((e = this.shouldUpdate(t)),
        e
          ? (this.willUpdate(t), this._$EO?.forEach((e) => e.hostUpdate?.()), this.update(t))
          : this._$EM())
    } catch (t) {
      throw ((e = !1), this._$EM(), t)
    }
    e && this._$AE(t)
  }
  willUpdate(e) {}
  _$AE(e) {
    ;(this._$EO?.forEach((e) => e.hostUpdated?.()),
      this.hasUpdated || ((this.hasUpdated = !0), this.firstUpdated(e)),
      this.updated(e))
  }
  _$EM() {
    ;((this._$AL = new Map()), (this.isUpdatePending = !1))
  }
  get updateComplete() {
    return this.getUpdateComplete()
  }
  getUpdateComplete() {
    return this._$ES
  }
  shouldUpdate(e) {
    return !0
  }
  update(e) {
    ;((this._$Eq &&= this._$Eq.forEach((e) => this._$ET(e, this[e]))), this._$EM())
  }
  updated(e) {}
  firstUpdated(e) {}
}
;((kr.elementStyles = []),
  (kr.shadowRootOptions = { mode: `open` }),
  (kr[Tr(`elementProperties`)] = new Map()),
  (kr[Tr(`finalized`)] = new Map()),
  wr?.({ ReactiveElement: kr }),
  (xr.reactiveElementVersions ??= []).push(`2.1.2`))
var Ar = globalThis,
  jr = (e) => e,
  Mr = Ar.trustedTypes,
  Nr = Mr ? Mr.createPolicy(`lit-html`, { createHTML: (e) => e }) : void 0,
  Pr = `$lit$`,
  I = `lit$${Math.random().toFixed(9).slice(2)}$`,
  Fr = `?` + I,
  Ir = `<${Fr}>`,
  L = document,
  Lr = () => L.createComment(``),
  Rr = (e) => e === null || (typeof e != `object` && typeof e != `function`),
  zr = Array.isArray,
  Br = (e) => zr(e) || typeof e?.[Symbol.iterator] == `function`,
  Vr = `[ 	
\f\r]`,
  Hr = /<(?:(!--|\/[^a-zA-Z])|(\/?[a-zA-Z][^>\s]*)|(\/?$))/g,
  Ur = /-->/g,
  Wr = />/g,
  R = RegExp(`>|${Vr}(?:([^\\s"'>=/]+)(${Vr}*=${Vr}*(?:[^ \t\n\f\r"'\`<>=]|("|')|))|$)`, `g`),
  Gr = /'/g,
  Kr = /"/g,
  qr = /^(?:script|style|textarea|title)$/i,
  z = (
    (e) =>
    (t, ...n) => ({ _$litType$: e, strings: t, values: n })
  )(1),
  B = Symbol.for(`lit-noChange`),
  V = Symbol.for(`lit-nothing`),
  Jr = new WeakMap(),
  H = L.createTreeWalker(L, 129)
function Yr(e, t) {
  if (!zr(e) || !e.hasOwnProperty(`raw`)) throw Error(`invalid template strings array`)
  return Nr === void 0 ? t : Nr.createHTML(t)
}
var Xr = (e, t) => {
    let n = e.length - 1,
      r = [],
      i,
      a = t === 2 ? `<svg>` : t === 3 ? `<math>` : ``,
      o = Hr
    for (let t = 0; t < n; t++) {
      let n = e[t],
        s,
        c,
        l = -1,
        u = 0
      for (; u < n.length && ((o.lastIndex = u), (c = o.exec(n)), c !== null);)
        ((u = o.lastIndex),
          o === Hr
            ? c[1] === `!--`
              ? (o = Ur)
              : c[1] === void 0
                ? c[2] === void 0
                  ? c[3] !== void 0 && (o = R)
                  : (qr.test(c[2]) && (i = RegExp(`</` + c[2], `g`)), (o = R))
                : (o = Wr)
            : o === R
              ? c[0] === `>`
                ? ((o = i ?? Hr), (l = -1))
                : c[1] === void 0
                  ? (l = -2)
                  : ((l = o.lastIndex - c[2].length),
                    (s = c[1]),
                    (o = c[3] === void 0 ? R : c[3] === `"` ? Kr : Gr))
              : o === Kr || o === Gr
                ? (o = R)
                : o === Ur || o === Wr
                  ? (o = Hr)
                  : ((o = R), (i = void 0)))
      let d = o === R && e[t + 1].startsWith(`/>`) ? ` ` : ``
      a +=
        o === Hr
          ? n + Ir
          : l >= 0
            ? (r.push(s), n.slice(0, l) + Pr + n.slice(l) + I + d)
            : n + I + (l === -2 ? t : d)
    }
    return [Yr(e, a + (e[n] || `<?>`) + (t === 2 ? `</svg>` : t === 3 ? `</math>` : ``)), r]
  },
  Zr = class e {
    constructor({ strings: t, _$litType$: n }, r) {
      let i
      this.parts = []
      let a = 0,
        o = 0,
        s = t.length - 1,
        c = this.parts,
        [l, u] = Xr(t, n)
      if (
        ((this.el = e.createElement(l, r)), (H.currentNode = this.el.content), n === 2 || n === 3)
      ) {
        let e = this.el.content.firstChild
        e.replaceWith(...e.childNodes)
      }
      for (; (i = H.nextNode()) !== null && c.length < s;) {
        if (i.nodeType === 1) {
          if (i.hasAttributes())
            for (let e of i.getAttributeNames())
              if (e.endsWith(Pr)) {
                let t = u[o++],
                  n = i.getAttribute(e).split(I),
                  r = /([.?@])?(.*)/.exec(t)
                ;(c.push({
                  type: 1,
                  index: a,
                  name: r[2],
                  strings: n,
                  ctor: r[1] === `.` ? ni : r[1] === `?` ? ri : r[1] === `@` ? ii : ti
                }),
                  i.removeAttribute(e))
              } else e.startsWith(I) && (c.push({ type: 6, index: a }), i.removeAttribute(e))
          if (qr.test(i.tagName)) {
            let e = i.textContent.split(I),
              t = e.length - 1
            if (t > 0) {
              i.textContent = Mr ? Mr.emptyScript : ``
              for (let n = 0; n < t; n++)
                (i.append(e[n], Lr()), H.nextNode(), c.push({ type: 2, index: ++a }))
              i.append(e[t], Lr())
            }
          }
        } else if (i.nodeType === 8)
          if (i.data === Fr) c.push({ type: 2, index: a })
          else {
            let e = -1
            for (; (e = i.data.indexOf(I, e + 1)) !== -1;)
              (c.push({ type: 7, index: a }), (e += I.length - 1))
          }
        a++
      }
    }
    static createElement(e, t) {
      let n = L.createElement(`template`)
      return ((n.innerHTML = e), n)
    }
  }
function Qr(e, t, n = e, r) {
  if (t === B) return t
  let i = r === void 0 ? n._$Cl : n._$Co?.[r],
    a = Rr(t) ? void 0 : t._$litDirective$
  return (
    i?.constructor !== a &&
      (i?._$AO?.(!1),
      a === void 0 ? (i = void 0) : ((i = new a(e)), i._$AT(e, n, r)),
      r === void 0 ? (n._$Cl = i) : ((n._$Co ??= [])[r] = i)),
    i !== void 0 && (t = Qr(e, i._$AS(e, t.values), i, r)),
    t
  )
}
var $r = class {
    constructor(e, t) {
      ;((this._$AV = []), (this._$AN = void 0), (this._$AD = e), (this._$AM = t))
    }
    get parentNode() {
      return this._$AM.parentNode
    }
    get _$AU() {
      return this._$AM._$AU
    }
    u(e) {
      let {
          el: { content: t },
          parts: n
        } = this._$AD,
        r = (e?.creationScope ?? L).importNode(t, !0)
      H.currentNode = r
      let i = H.nextNode(),
        a = 0,
        o = 0,
        s = n[0]
      for (; s !== void 0;) {
        if (a === s.index) {
          let t
          ;(s.type === 2
            ? (t = new ei(i, i.nextSibling, this, e))
            : s.type === 1
              ? (t = new s.ctor(i, s.name, s.strings, this, e))
              : s.type === 6 && (t = new ai(i, this, e)),
            this._$AV.push(t),
            (s = n[++o]))
        }
        a !== s?.index && ((i = H.nextNode()), a++)
      }
      return ((H.currentNode = L), r)
    }
    p(e) {
      let t = 0
      for (let n of this._$AV)
        (n !== void 0 &&
          (n.strings === void 0 ? n._$AI(e[t]) : (n._$AI(e, n, t), (t += n.strings.length - 2))),
          t++)
    }
  },
  ei = class e {
    get _$AU() {
      return this._$AM?._$AU ?? this._$Cv
    }
    constructor(e, t, n, r) {
      ;((this.type = 2),
        (this._$AH = V),
        (this._$AN = void 0),
        (this._$AA = e),
        (this._$AB = t),
        (this._$AM = n),
        (this.options = r),
        (this._$Cv = r?.isConnected ?? !0))
    }
    get parentNode() {
      let e = this._$AA.parentNode,
        t = this._$AM
      return (t !== void 0 && e?.nodeType === 11 && (e = t.parentNode), e)
    }
    get startNode() {
      return this._$AA
    }
    get endNode() {
      return this._$AB
    }
    _$AI(e, t = this) {
      ;((e = Qr(this, e, t)),
        Rr(e)
          ? e === V || e == null || e === ``
            ? (this._$AH !== V && this._$AR(), (this._$AH = V))
            : e !== this._$AH && e !== B && this._(e)
          : e._$litType$ === void 0
            ? e.nodeType === void 0
              ? Br(e)
                ? this.k(e)
                : this._(e)
              : this.T(e)
            : this.$(e))
    }
    O(e) {
      return this._$AA.parentNode.insertBefore(e, this._$AB)
    }
    T(e) {
      this._$AH !== e && (this._$AR(), (this._$AH = this.O(e)))
    }
    _(e) {
      ;(this._$AH !== V && Rr(this._$AH)
        ? (this._$AA.nextSibling.data = e)
        : this.T(L.createTextNode(e)),
        (this._$AH = e))
    }
    $(e) {
      let { values: t, _$litType$: n } = e,
        r =
          typeof n == `number`
            ? this._$AC(e)
            : (n.el === void 0 && (n.el = Zr.createElement(Yr(n.h, n.h[0]), this.options)), n)
      if (this._$AH?._$AD === r) this._$AH.p(t)
      else {
        let e = new $r(r, this),
          n = e.u(this.options)
        ;(e.p(t), this.T(n), (this._$AH = e))
      }
    }
    _$AC(e) {
      let t = Jr.get(e.strings)
      return (t === void 0 && Jr.set(e.strings, (t = new Zr(e))), t)
    }
    k(t) {
      zr(this._$AH) || ((this._$AH = []), this._$AR())
      let n = this._$AH,
        r,
        i = 0
      for (let a of t)
        (i === n.length
          ? n.push((r = new e(this.O(Lr()), this.O(Lr()), this, this.options)))
          : (r = n[i]),
          r._$AI(a),
          i++)
      i < n.length && (this._$AR(r && r._$AB.nextSibling, i), (n.length = i))
    }
    _$AR(e = this._$AA.nextSibling, t) {
      for (this._$AP?.(!1, !0, t); e !== this._$AB;) {
        let t = jr(e).nextSibling
        ;(jr(e).remove(), (e = t))
      }
    }
    setConnected(e) {
      this._$AM === void 0 && ((this._$Cv = e), this._$AP?.(e))
    }
  },
  ti = class {
    get tagName() {
      return this.element.tagName
    }
    get _$AU() {
      return this._$AM._$AU
    }
    constructor(e, t, n, r, i) {
      ;((this.type = 1),
        (this._$AH = V),
        (this._$AN = void 0),
        (this.element = e),
        (this.name = t),
        (this._$AM = r),
        (this.options = i),
        n.length > 2 || n[0] !== `` || n[1] !== ``
          ? ((this._$AH = Array(n.length - 1).fill(new String())), (this.strings = n))
          : (this._$AH = V))
    }
    _$AI(e, t = this, n, r) {
      let i = this.strings,
        a = !1
      if (i === void 0)
        ((e = Qr(this, e, t, 0)),
          (a = !Rr(e) || (e !== this._$AH && e !== B)),
          a && (this._$AH = e))
      else {
        let r = e,
          o,
          s
        for (e = i[0], o = 0; o < i.length - 1; o++)
          ((s = Qr(this, r[n + o], t, o)),
            s === B && (s = this._$AH[o]),
            (a ||= !Rr(s) || s !== this._$AH[o]),
            s === V ? (e = V) : e !== V && (e += (s ?? ``) + i[o + 1]),
            (this._$AH[o] = s))
      }
      a && !r && this.j(e)
    }
    j(e) {
      e === V
        ? this.element.removeAttribute(this.name)
        : this.element.setAttribute(this.name, e ?? ``)
    }
  },
  ni = class extends ti {
    constructor() {
      ;(super(...arguments), (this.type = 3))
    }
    j(e) {
      this.element[this.name] = e === V ? void 0 : e
    }
  },
  ri = class extends ti {
    constructor() {
      ;(super(...arguments), (this.type = 4))
    }
    j(e) {
      this.element.toggleAttribute(this.name, !!e && e !== V)
    }
  },
  ii = class extends ti {
    constructor(e, t, n, r, i) {
      ;(super(e, t, n, r, i), (this.type = 5))
    }
    _$AI(e, t = this) {
      if ((e = Qr(this, e, t, 0) ?? V) === B) return
      let n = this._$AH,
        r =
          (e === V && n !== V) ||
          e.capture !== n.capture ||
          e.once !== n.once ||
          e.passive !== n.passive,
        i = e !== V && (n === V || r)
      ;(r && this.element.removeEventListener(this.name, this, n),
        i && this.element.addEventListener(this.name, this, e),
        (this._$AH = e))
    }
    handleEvent(e) {
      typeof this._$AH == `function`
        ? this._$AH.call(this.options?.host ?? this.element, e)
        : this._$AH.handleEvent(e)
    }
  },
  ai = class {
    constructor(e, t, n) {
      ;((this.element = e),
        (this.type = 6),
        (this._$AN = void 0),
        (this._$AM = t),
        (this.options = n))
    }
    get _$AU() {
      return this._$AM._$AU
    }
    _$AI(e) {
      Qr(this, e)
    }
  },
  oi = Ar.litHtmlPolyfillSupport
;(oi?.(Zr, ei), (Ar.litHtmlVersions ??= []).push(`3.3.3`))
var si = (e, t, n) => {
    let r = n?.renderBefore ?? t,
      i = r._$litPart$
    if (i === void 0) {
      let e = n?.renderBefore ?? null
      r._$litPart$ = i = new ei(t.insertBefore(Lr(), e), e, void 0, n ?? {})
    }
    return (i._$AI(e), i)
  },
  ci = globalThis,
  U = class extends kr {
    constructor() {
      ;(super(...arguments), (this.renderOptions = { host: this }), (this._$Do = void 0))
    }
    createRenderRoot() {
      let e = super.createRenderRoot()
      return ((this.renderOptions.renderBefore ??= e.firstChild), e)
    }
    update(e) {
      let t = this.render()
      ;(this.hasUpdated || (this.renderOptions.isConnected = this.isConnected),
        super.update(e),
        (this._$Do = si(t, this.renderRoot, this.renderOptions)))
    }
    connectedCallback() {
      ;(super.connectedCallback(), this._$Do?.setConnected(!0))
    }
    disconnectedCallback() {
      ;(super.disconnectedCallback(), this._$Do?.setConnected(!1))
    }
    render() {
      return B
    }
  }
;((U._$litElement$ = !0), (U.finalized = !0), ci.litElementHydrateSupport?.({ LitElement: U }))
var li = ci.litElementPolyfillSupport
;(li?.({ LitElement: U }), (ci.litElementVersions ??= []).push(`4.2.2`))
var ui = { attribute: !0, type: String, converter: Er, reflect: !1, hasChanged: Dr },
  di = (e = ui, t, n) => {
    let { kind: r, metadata: i } = n,
      a = globalThis.litPropertyMetadata.get(i)
    if (
      (a === void 0 && globalThis.litPropertyMetadata.set(i, (a = new Map())),
      r === `setter` && ((e = Object.create(e)).wrapped = !0),
      a.set(n.name, e),
      r === `accessor`)
    ) {
      let { name: r } = n
      return {
        set(n) {
          let i = t.get.call(this)
          ;(t.set.call(this, n), this.requestUpdate(r, i, e, !0, n))
        },
        init(t) {
          return (t !== void 0 && this.C(r, void 0, e, t), t)
        }
      }
    }
    if (r === `setter`) {
      let { name: r } = n
      return function (n) {
        let i = this[r]
        ;(t.call(this, n), this.requestUpdate(r, i, e, !0, n))
      }
    }
    throw Error(`Unsupported decorator location: ` + r)
  }
function W(e) {
  return (t, n) =>
    typeof n == `object`
      ? di(e, t, n)
      : ((e, t, n) => {
          let r = t.hasOwnProperty(n)
          return (
            t.constructor.createProperty(n, e),
            r ? Object.getOwnPropertyDescriptor(t, n) : void 0
          )
        })(e, t, n)
}
function fi(e) {
  return W({ ...e, state: !0, attribute: !1 })
}
var pi = { ATTRIBUTE: 1, CHILD: 2, PROPERTY: 3, BOOLEAN_ATTRIBUTE: 4, EVENT: 5, ELEMENT: 6 },
  mi =
    (e) =>
    (...t) => ({ _$litDirective$: e, values: t }),
  hi = class {
    constructor(e) {}
    get _$AU() {
      return this._$AM._$AU
    }
    _$AT(e, t, n) {
      ;((this._$Ct = e), (this._$AM = t), (this._$Ci = n))
    }
    _$AS(e, t) {
      return this.update(e, t)
    }
    update(e, t) {
      return this.render(...t)
    }
  },
  gi = mi(
    class extends hi {
      constructor(e) {
        if ((super(e), e.type !== pi.ATTRIBUTE || e.name !== `class` || e.strings?.length > 2))
          throw Error(
            '`classMap()` can only be used in the `class` attribute and must be the only part in the attribute.'
          )
      }
      render(e) {
        return (
          ` ` +
          Object.keys(e)
            .filter((t) => e[t])
            .join(` `) +
          ` `
        )
      }
      update(e, [t]) {
        if (this.st === void 0) {
          ;((this.st = new Set()),
            e.strings !== void 0 &&
              (this.nt = new Set(
                e.strings
                  .join(` `)
                  .split(/\s/)
                  .filter((e) => e !== ``)
              )))
          for (let e in t) t[e] && !this.nt?.has(e) && this.st.add(e)
          return this.render(t)
        }
        let n = e.element.classList
        for (let e of this.st) e in t || (n.remove(e), this.st.delete(e))
        for (let e in t) {
          let r = !!t[e]
          r === this.st.has(e) ||
            this.nt?.has(e) ||
            (r ? (n.add(e), this.st.add(e)) : (n.remove(e), this.st.delete(e)))
        }
        return B
      }
    }
  ),
  _i = `important`,
  vi = ` !important`,
  yi = mi(
    class extends hi {
      constructor(e) {
        if ((super(e), e.type !== pi.ATTRIBUTE || e.name !== `style` || e.strings?.length > 2))
          throw Error(
            'The `styleMap` directive must be used in the `style` attribute and must be the only part in the attribute.'
          )
      }
      render(e) {
        return Object.keys(e).reduce((t, n) => {
          let r = e[n]
          return r == null
            ? t
            : t +
                `${(n = n.includes(`-`) ? n : n.replace(/(?:^(webkit|moz|ms|o)|)(?=[A-Z])/g, `-$&`).toLowerCase())}:${r};`
        }, ``)
      }
      update(e, [t]) {
        let { style: n } = e.element
        if (this.ft === void 0) return ((this.ft = new Set(Object.keys(t))), this.render(t))
        for (let e of this.ft)
          t[e] ?? (this.ft.delete(e), e.includes(`-`) ? n.removeProperty(e) : (n[e] = null))
        for (let e in t) {
          let r = t[e]
          if (r != null) {
            this.ft.add(e)
            let t = typeof r == `string` && r.endsWith(vi)
            e.includes(`-`) || t
              ? n.setProperty(e, t ? r.slice(0, -11) : r, t ? _i : ``)
              : (n[e] = r)
          }
        }
        return B
      }
    }
  ),
  G = {
    d: (e, t) => {
      for (var n in t)
        G.o(t, n) && !G.o(e, n) && Object.defineProperty(e, n, { enumerable: !0, get: t[n] })
    },
    o: (e, t) => Object.prototype.hasOwnProperty.call(e, t),
    r: (e) => {
      ;(typeof Symbol < `u` &&
        Symbol.toStringTag &&
        Object.defineProperty(e, Symbol.toStringTag, { value: `Module` }),
        Object.defineProperty(e, '__esModule', { value: !0 }))
    }
  },
  bi = {}
;(G.r(bi), G.d(bi, { templates: () => ga }))
var xi = {}
;(G.r(xi), G.d(xi, { templates: () => _a }))
var Si = {}
;(G.r(Si), G.d(Si, { templates: () => va }))
var Ci = {}
;(G.r(Ci), G.d(Ci, { templates: () => ya }))
var wi = {}
;(G.r(wi), G.d(wi, { templates: () => ba }))
var Ti = {}
;(G.r(Ti), G.d(Ti, { templates: () => xa }))
var Ei = {}
;(G.r(Ei), G.d(Ei, { templates: () => Sa }))
var Di = {}
;(G.r(Di), G.d(Di, { templates: () => Ca }))
var Oi = {}
;(G.r(Oi), G.d(Oi, { templates: () => wa }))
var ki = {}
;(G.r(ki), G.d(ki, { templates: () => Ta }))
var Ai = {}
;(G.r(Ai), G.d(Ai, { templates: () => Ea }))
var ji = {}
;(G.r(ji), G.d(ji, { templates: () => Da }))
var Mi = {}
;(G.r(Mi), G.d(Mi, { templates: () => Oa }))
var Ni = {}
;(G.r(Ni), G.d(Ni, { templates: () => ka }))
var Pi = {}
;(G.r(Pi), G.d(Pi, { templates: () => Aa }))
var Fi = {}
;(G.r(Fi), G.d(Fi, { templates: () => ja }))
var Ii = {}
;(G.r(Ii), G.d(Ii, { templates: () => Ma }))
var Li = {}
;(G.r(Li), G.d(Li, { templates: () => Na }))
var Ri = {}
;(G.r(Ri), G.d(Ri, { templates: () => Pa }))
var zi = {}
;(G.r(zi), G.d(zi, { templates: () => Fa }))
var Bi = {}
;(G.r(Bi), G.d(Bi, { templates: () => Ia }))
var Vi = {}
;(G.r(Vi), G.d(Vi, { templates: () => La }))
var Hi = {}
;(G.r(Hi), G.d(Hi, { templates: () => Ra }))
var Ui = {}
;(G.r(Ui), G.d(Ui, { templates: () => za }))
var Wi = {}
;(G.r(Wi), G.d(Wi, { templates: () => Ba }))
var Gi = {}
;(G.r(Gi), G.d(Gi, { templates: () => Va }))
var Ki = {}
;(G.r(Ki), G.d(Ki, { templates: () => Ha }))
var qi = {}
;(G.r(qi), G.d(qi, { templates: () => Ua }))
var Ji = (e, t, n) => {
    let r = e[0]
    for (let i = 1; i < e.length; i++) ((r += t[n ? n[i - 1] : i - 1]), (r += e[i]))
    return r
  },
  Yi = (e) => {
    return typeof (t = e) != `string` && `strTag` in t ? Ji(e.strings, e.values) : e
    var t
  },
  K = Yi,
  Xi = !1,
  Zi = `lit-localize-status`,
  Qi = class {
    constructor(e) {
      ;((this.__litLocalizeEventHandler = (e) => {
        e.detail.status === `ready` && this.host.requestUpdate()
      }),
        (this.host = e))
    }
    hostConnected() {
      window.addEventListener(Zi, this.__litLocalizeEventHandler)
    }
    hostDisconnected() {
      window.removeEventListener(Zi, this.__litLocalizeEventHandler)
    }
  },
  $i = (e) => e.addController(new Qi(e)),
  ea = class {
    constructor() {
      ;((this.settled = !1),
        (this.promise = new Promise((e, t) => {
          ;((this._resolve = e), (this._reject = t))
        })))
    }
    resolve(e) {
      ;((this.settled = !0), this._resolve(e))
    }
    reject(e) {
      ;((this.settled = !0), this._reject(e))
    }
  },
  q = []
for (let e = 0; e < 256; e++) q[e] = ((e >> 4) & 15).toString(16) + (15 & e).toString(16)
function ta(e, t) {
  return (
    (t ? `h` : `s`) +
    (function (e) {
      let t = 0,
        n = 8997,
        r = 0,
        i = 33826,
        a = 0,
        o = 40164,
        s = 0,
        c = 52210
      for (let l = 0; l < e.length; l++)
        ((n ^= e.charCodeAt(l)),
          (t = 435 * n),
          (r = 435 * i),
          (a = 435 * o),
          (s = 435 * c),
          (a += n << 8),
          (s += i << 8),
          (r += t >>> 16),
          (n = 65535 & t),
          (a += r >>> 16),
          (i = 65535 & r),
          (c = (s + (a >>> 16)) & 65535),
          (o = 65535 & a))
      return (
        q[c >> 8] +
        q[255 & c] +
        q[o >> 8] +
        q[255 & o] +
        q[i >> 8] +
        q[255 & i] +
        q[n >> 8] +
        q[255 & n]
      )
    })(typeof e == `string` ? e : e.join(``))
  )
}
var na = new WeakMap(),
  ra = new Map()
function ia(e, t, n) {
  if (e) {
    let r =
      e[
        n?.id ??
          (function (e) {
            let t = typeof e == `string` ? e : e.strings,
              n = ra.get(t)
            return (
              n === void 0 && ((n = ta(t, typeof e != `string` && !(`strTag` in e))), ra.set(t, n)),
              n
            )
          })(t)
      ]
    if (r) {
      if (typeof r == `string`) return r
      if (`strTag` in r) return Ji(r.strings, t.values, r.values)
      {
        let e = na.get(r)
        return (
          e === void 0 && ((e = r.values), na.set(r, e)),
          { ...r, values: e.map((e) => t.values[e]) }
        )
      }
    }
  }
  return Yi(t)
}
function aa(e) {
  window.dispatchEvent(new CustomEvent(Zi, { detail: e }))
}
var oa,
  sa,
  ca,
  la,
  ua,
  da = ``,
  J = new ea()
J.resolve()
var fa = 0,
  pa = () => da,
  ma = (e) => {
    if (e === (oa ?? da)) return J.promise
    if (!ca || !la) throw Error(`Internal error`)
    if (!ca.has(e)) throw Error(`Invalid locale code`)
    fa++
    let t = fa
    return (
      (oa = e),
      J.settled && (J = new ea()),
      aa({ status: `loading`, loadingLocale: e }),
      (e === sa ? Promise.resolve({ templates: void 0 }) : la(e)).then(
        (n) => {
          fa === t &&
            ((da = e),
            (oa = void 0),
            (ua = n.templates),
            aa({ status: `ready`, readyLocale: e }),
            J.resolve())
        },
        (n) => {
          fa === t &&
            (aa({ status: `error`, errorLocale: e, errorMessage: n.toString() }), J.reject(n))
        }
      ),
      J.promise
    )
  },
  ha =
    `bg.ca-ES.cs.da.de.el.es.fa.fr.he.hu.it.ja.km.ko.nl.no.pl.pt.ru.sk.sr.sv.tr.uk.vi.zh-CN.zh-HK`.split(
      `.`
    ),
  ga = {
    s182ab2d6c997515f: `Добавете го към началния си екран за по-добро преживяване и лесен достъп.`,
    s224cbcec014ef6b5: `Натиснете „Сподели“ в лентата за навигация.`,
    s37a9e8aec5713460: `Разшири`,
    s386eca8362ff6155: `Натиснете „Още“, ако няма икона „Сподели“`,
    s4e1e10a6ca408245: `Натиснете „Добави към началния екран“`,
    s6196153c4b0c1ea0: `Инсталирайте`,
    s633502f7cff4f847: `Отворете менюто на браузъра си`,
    s681e399d63311fba: `Покажи галерия`,
    s7f0591f08e318eda: `Натиснете „Още“ в менюто „Сподели“`,
    s8114bd55cae5a22b: `Натиснете „Добави към Dock“`,
    s922329d6f6213590: `Добави към Dock`,
    s9af56bf005b49c74: `Превъртете надолу до „Добави към началния екран“`,
    sa5ef80b4bb9b39f8: `Свий`,
    sba52286c21552a4e: `Инсталирайте го на вашето устройство за по-пълноценно изживяване и по-лесен достъп.`,
    sc16e00a7a8b2fde2: `Назад`,
    scdaf4bbff76674c8: `Добави към началния екран`,
    se0e473adfda8066c: `Отворете в основния си браузър`,
    se740f75b95a51807: `Добавете го към Dock за по-пълноценно преживяване и по-лесен достъп.`,
    sfea652f6580ff086: `Този сайт работи като приложение.`
  },
  _a = {
    s182ab2d6c997515f: `Добавьте его на экран «Домой» — это откроет дополнительные возможности и сделает использование удобнее.`,
    s224cbcec014ef6b5: `Нажмите "Поделиться"`,
    s37a9e8aec5713460: `Подробнее`,
    s386eca8362ff6155: `Нажмите "Еще", если нет значка "Поделиться"`,
    s4e1e10a6ca408245: `Нажмите "Добавить на главный экран"`,
    s6196153c4b0c1ea0: `Установить`,
    s633502f7cff4f847: `Откройте меню вашего браузера`,
    s681e399d63311fba: `Показать галерею`,
    s7f0591f08e318eda: `Нажмите "Еще" в меню "Поделиться"`,
    s8114bd55cae5a22b: `Нажмите "Добавить в Dock"`,
    s922329d6f6213590: `Добавить в Dock`,
    s9af56bf005b49c74: `Прокрутите вниз до "На экран «Домой»"`,
    sa5ef80b4bb9b39f8: `Свернуть`,
    sba52286c21552a4e: `Установите это на ваше устройство, чтобы получить дополнительные возможности и удобство использования.`,
    sc16e00a7a8b2fde2: `Назад`,
    scdaf4bbff76674c8: `На экран «Домой»`,
    se0e473adfda8066c: `Откройте в вашем основном браузере`,
    se740f75b95a51807: `Добавьте его в Dock — это откроет дополнительные возможности и сделает использование удобнее.`,
    sfea652f6580ff086: `Этот веб-сайт имеет функционал приложения.`
  },
  va = {
    s182ab2d6c997515f: `Daha iyi bir deneyim ve kolay erişim için Ana Ekranınıza ekleyin.`,
    s224cbcec014ef6b5: `Gezinme çubuğunda Paylaş'a basın`,
    s37a9e8aec5713460: `Daha Fazla`,
    s386eca8362ff6155: `Paylaş simgesi yoksa Daha Fazla'ya basın`,
    s4e1e10a6ca408245: `"Ana Ekrana Ekle"ye dokunun`,
    s6196153c4b0c1ea0: `Yükle`,
    s633502f7cff4f847: `Tarayıcı menünüzü açın`,
    s681e399d63311fba: `Galeriyi Göster`,
    s7f0591f08e318eda: `Paylaş menüsünde Daha Fazla'ya basın`,
    s8114bd55cae5a22b: `Dock’a ekleye basın`,
    s922329d6f6213590: `Dock’a Ekle`,
    s9af56bf005b49c74: `"Ana Ekrana Ekle" seçeneğine kadar aşağı kaydırın`,
    sa5ef80b4bb9b39f8: `Küçült`,
    sba52286c21552a4e: `Daha iyi bir deneyim ve kolay erişim için cihazınıza yükleyin.`,
    sc16e00a7a8b2fde2: `Geri`,
    scdaf4bbff76674c8: `Ana Ekrana Ekle`,
    se0e473adfda8066c: `Ana tarayıcınızda açın`,
    se740f75b95a51807: `Daha iyi bir deneyim ve kolay erişim için Dock’a ekleyin.`,
    sfea652f6580ff086: `Bu site uygulama işlevselliğine sahiptir.`
  },
  ya = {
    s182ab2d6c997515f: `Fügen Sie es zu Ihrem Startbildschirm hinzu, um eine umfassende Erfahrung und einen leichten Zugriff zu erhalten.`,
    s224cbcec014ef6b5: `Drücken Sie auf Teilen in der Navigationsleiste`,
    s37a9e8aec5713460: `Mehr`,
    s386eca8362ff6155: `Drücken Sie auf Mehr, wenn kein Teilen-Symbol vorhanden ist`,
    s4e1e10a6ca408245: `Tippen Sie auf "Zum Startbildschirm hinzufügen"`,
    s6196153c4b0c1ea0: `Installieren`,
    s633502f7cff4f847: `Öffnen Sie das Menü Ihres Browsers`,
    s681e399d63311fba: `Galerie anzeigen`,
    s7f0591f08e318eda: `Drücken Sie auf Mehr im Teilen-Menü`,
    s8114bd55cae5a22b: `Drücken Sie auf Zum Dock hinzufügen`,
    s922329d6f6213590: `Zum Dock hinzufügen`,
    s9af56bf005b49c74: `Scrollen Sie nach unten zu "Zum Startbildschirm hinzufügen"`,
    sa5ef80b4bb9b39f8: `Weniger`,
    sba52286c21552a4e: `Installieren Sie es auf Ihrem Gerät für eine umfassende Erfahrung und einen leichten Zugriff.`,
    sc16e00a7a8b2fde2: `Zurück`,
    scdaf4bbff76674c8: `Hinzufügen zum Startbildschirm`,
    se0e473adfda8066c: `Öffnen Sie es in Ihrem Hauptbrowser`,
    se740f75b95a51807: `Fügen Sie es zu Ihrem Dock hinzu, um eine umfassende Erfahrung und einen leichten Zugriff zu erhalten.`,
    sfea652f6580ff086: `Diese Website verfügt über App-Funktionalität.`
  },
  ba = {
    s182ab2d6c997515f: `Añádelo a tu pantalla de inicio para una experiencia amplia y acceso fácil.`,
    s224cbcec014ef6b5: `Presionar Compartir en la barra de direcciones`,
    s37a9e8aec5713460: `Más`,
    s386eca8362ff6155: `Presiona Más si no hay icono de Compartir`,
    s4e1e10a6ca408245: `Toca "Añadir a pantalla de inicio"`,
    s6196153c4b0c1ea0: `Instalar`,
    s633502f7cff4f847: `Abre el menú de tu navegador`,
    s681e399d63311fba: `Mostrar galería`,
    s7f0591f08e318eda: `Presiona Más en el menú de Compartir`,
    s8114bd55cae5a22b: `Presionar Añadir al Dock`,
    s922329d6f6213590: `Añadir al Dock`,
    s9af56bf005b49c74: `Desplázate hacia abajo hasta "Añadir a pantalla de inicio"`,
    sa5ef80b4bb9b39f8: `Menos`,
    sba52286c21552a4e: `Instálalo en tu dispositivo para una experiencia amplia y acceso fácil.`,
    sc16e00a7a8b2fde2: `Atrás`,
    scdaf4bbff76674c8: `Añadir a pantalla de inicio`,
    se0e473adfda8066c: `Abre en tu navegador principal`,
    se740f75b95a51807: `Añádelo a tu Dock para una experiencia amplia y acceso fácil.`,
    sfea652f6580ff086: `Este sitio tiene funcionalidad de aplicación.`
  },
  xa = {
    s182ab2d6c997515f: `Zet het op je beginscherm voor een uitgebreide ervaring en gemakkelijke toegang.`,
    s224cbcec014ef6b5: `Druk op delen in de navigatiebalk`,
    s37a9e8aec5713460: `Meer`,
    s386eca8362ff6155: `Druk op Meer als er geen Deel-icoon is`,
    s4e1e10a6ca408245: `Tik op "Zet op beginscherm"`,
    s6196153c4b0c1ea0: `Installeren`,
    s633502f7cff4f847: `Open je browsermenu`,
    s681e399d63311fba: `Galerij tonen`,
    s7f0591f08e318eda: `Druk op Meer in het Deel-menu`,
    s8114bd55cae5a22b: `Druk op Toevoegen aan Dock`,
    s922329d6f6213590: `Toevoegen aan Dock`,
    s9af56bf005b49c74: `Scrol omlaag en klik op "Zet op beginscherm"`,
    sa5ef80b4bb9b39f8: `Minder`,
    sba52286c21552a4e: `Installeer het op je apparaat voor een uitgebreide ervaring en gemakkelijke toegang.`,
    sc16e00a7a8b2fde2: `Terug`,
    scdaf4bbff76674c8: `Zet op beginscherm`,
    se0e473adfda8066c: `Open in je hoofdbrowser`,
    se740f75b95a51807: `Voeg het toe aan je Dock voor een uitgebreide ervaring en makkelijke toegang.`,
    sfea652f6580ff086: `Deze site heeft app-functionaliteit.`
  },
  Sa = {
    s182ab2d6c997515f: `Προσθέστε το στην Οθόνη Αφετηρίας για εκτεταμένη εμπειρία και εύκολη πρόσβαση.`,
    s224cbcec014ef6b5: `Πατήστε "Κοινή χρήση" στη γραμμή πλοήγησης`,
    s37a9e8aec5713460: `Περισσότερα`,
    s386eca8362ff6155: `Πατήστε Περισσότερα αν δεν υπάρχει εικονίδιο Κοινοποίησης`,
    s4e1e10a6ca408245: `Πατήστε "Προσθήκη στην οθόνη Αφετηρίας"`,
    s6196153c4b0c1ea0: `Εγκατάσταση`,
    s633502f7cff4f847: `Ανοίξτε το μενού του περιηγητή σας`,
    s681e399d63311fba: `Εμφάνιση συλλογής`,
    s7f0591f08e318eda: `Πατήστε Περισσότερα στο μενού Κοινοποίησης`,
    s8114bd55cae5a22b: `Πατήστε "Προσθήκη στο Dock"`,
    s922329d6f6213590: `Προσθήκη στο Dock`,
    s9af56bf005b49c74: `Κάντε κύλιση προς τα κάτω στο "Προσθήκη στην οθόνη Αφετηρίας"`,
    sa5ef80b4bb9b39f8: `Λιγότερα`,
    sba52286c21552a4e: `Εγκαταστήστε το στη συσκευή σας για εκτεταμένη εμπειρία και εύκολη πρόσβαση.`,
    sc16e00a7a8b2fde2: `Πίσω`,
    scdaf4bbff76674c8: `Προσθήκη στην οθόνη Αφετηρίας`,
    se0e473adfda8066c: `Ανοίξτε στον κύριο περιηγητή σας`,
    se740f75b95a51807: `Προσθέστε το στο Dock για εκτεταμένη εμπειρία και εύκολη πρόσβαση.`,
    sfea652f6580ff086: `Αυτός ο ιστότοπος έχει λειτουργικότητα εφαρμογής.`
  },
  Ca = {
    s182ab2d6c997515f: `Ajoutez-le à votre écran d'accueil pour une expérience étendue et un accès facile.`,
    s224cbcec014ef6b5: `Appuyez sur Partager dans la barre de navigation`,
    s37a9e8aec5713460: `Plus`,
    s386eca8362ff6155: `Appuyez sur Plus s'il n'y a pas d'icône Partager`,
    s4e1e10a6ca408245: `Touchez "Ajouter à l'écran d'accueil"`,
    s6196153c4b0c1ea0: `Installer`,
    s633502f7cff4f847: `Ouvrez le menu de votre navigateur`,
    s681e399d63311fba: `Afficher la galerie`,
    s7f0591f08e318eda: `Appuyez sur Plus dans le menu Partager`,
    s8114bd55cae5a22b: `Appuyez sur Ajouter au Dock`,
    s922329d6f6213590: `Ajouter au Dock`,
    s9af56bf005b49c74: `Faites défiler vers le bas jusqu'à "Ajouter à l'écran d'accueil"`,
    sa5ef80b4bb9b39f8: `Moins`,
    sba52286c21552a4e: `Installez-le sur votre appareil pour une expérience complète et un accès facile.`,
    sc16e00a7a8b2fde2: `Retour`,
    scdaf4bbff76674c8: `Ajouter à l'écran d'accueil`,
    se0e473adfda8066c: `Ouvrir dans votre navigateur principal`,
    se740f75b95a51807: `Ajoutez-le à votre Dock pour une expérience étendue et un accès facile.`,
    sfea652f6580ff086: `Ce site possède des fonctionnalités d'application.`
  },
  wa = {
    s182ab2d6c997515f: `Додајте га на Home Screen за широке могућности и лак приступ.`,
    s224cbcec014ef6b5: `Притисните Share у навигационој траци`,
    s37a9e8aec5713460: `Више`,
    s386eca8362ff6155: `Притисните Више ако нема иконе за дељење`,
    s4e1e10a6ca408245: `Додирните "Add to Home Screen"`,
    s6196153c4b0c1ea0: `Инсталирај`,
    s633502f7cff4f847: `Отворите мени вашег прегледача`,
    s681e399d63311fba: `Прикажи галерију`,
    s7f0591f08e318eda: `Притисните Више у Share менију`,
    s8114bd55cae5a22b: `3) Притисните Add to Dock`,
    s9af56bf005b49c74: `Померите се надоле до "Add to Home Screen"`,
    sa5ef80b4bb9b39f8: `Мање`,
    sba52286c21552a4e: `Инсталирајте га на вашем уређају за широке могућности и лак приступ.`,
    sc16e00a7a8b2fde2: `Назад`,
    se0e473adfda8066c: `Отворите у вашем главном прегледачу`,
    se740f75b95a51807: `Додајте га у вашу Dock за широке могућности и лак приступ.`,
    sfea652f6580ff086: `Овај сајт има функционалност апликације.`,
    s922329d6f6213590: `Add to Dock`,
    scdaf4bbff76674c8: `Add to Home Screen`
  },
  Ta = {
    s182ab2d6c997515f: `Dodaj do swojego Ekranu Głównego, aby uzyskać bogate doświadczenie i łatwy dostęp.`,
    s224cbcec014ef6b5: `Wybierz "Udostępnij"`,
    s37a9e8aec5713460: `Więcej`,
    s386eca8362ff6155: `Naciśnij Więcej, jeśli brak ikony Udostępnij`,
    s4e1e10a6ca408245: `Naciśnij "Dodaj do Ekranu Głównego"`,
    s6196153c4b0c1ea0: `Zainstaluj`,
    s633502f7cff4f847: `Otwórz menu przeglądarki`,
    s681e399d63311fba: `Pokaż galerię`,
    s7f0591f08e318eda: `Naciśnij Więcej w menu Udostępnij`,
    s8114bd55cae5a22b: `Wybierz "Dodaj do Docka"`,
    s922329d6f6213590: `Dodaj do Docka`,
    s9af56bf005b49c74: `Przewiń w dół do opcji "Dodaj do Ekranu Głównego"`,
    sa5ef80b4bb9b39f8: `Mniej`,
    sba52286c21552a4e: `Zainstaluj na swoim urządzeniu, aby uzyskać bogate doświadczenie i łatwy dostęp.`,
    sc16e00a7a8b2fde2: `Wstecz`,
    scdaf4bbff76674c8: `Dodaj do Ekranu Głównego`,
    se0e473adfda8066c: `Otwórz w swojej głównej przeglądarce`,
    se740f75b95a51807: `Dodaj do swojego Docka, aby uzyskać bogate doświadczenie i łatwy dostęp.`,
    sfea652f6580ff086: `Ta strona posiada funkcje aplikacji.`
  },
  Ea = {
    s182ab2d6c997515f: `Додайте на Домашній екран для зручного доступу та ширших можливостей.`,
    s224cbcec014ef6b5: `Натиснути «Поділитися»`,
    s37a9e8aec5713460: `Детальніше`,
    s386eca8362ff6155: `Натисніть «Більше», якщо немає значка «Поділитися»`,
    s4e1e10a6ca408245: `Натиснути «На Початковий экран»`,
    s6196153c4b0c1ea0: `Встановити`,
    s633502f7cff4f847: `Відкрити меню браузера`,
    s681e399d63311fba: `Показати галерею`,
    s7f0591f08e318eda: `Натисніть «Більше» в меню «Поділитися»`,
    s8114bd55cae5a22b: `Натиснути «Додати на Dock»`,
    s922329d6f6213590: `Додати на Dock`,
    s9af56bf005b49c74: `Прокрутіть вниз до «На Початковий экран»`,
    sa5ef80b4bb9b39f8: `Згорнути`,
    sba52286c21552a4e: `Встановіть на ваш пристрій для зручного доступу та ширших можливостей.`,
    sc16e00a7a8b2fde2: `Назад`,
    scdaf4bbff76674c8: `На Початковий экран`,
    se0e473adfda8066c: `Відкрити у вашому основному браузері`,
    se740f75b95a51807: `Додайте на панель Dock для зручного доступу та ширших можливостей.`,
    sfea652f6580ff086: `Цей сайт має функції додатку.`
  },
  Da = {
    s182ab2d6c997515f: `將其加入主屏幕，以獲得更豐富的體驗和便捷訪問。`,
    s224cbcec014ef6b5: `點擊列表上的分享按鈕`,
    s37a9e8aec5713460: `詳細資訊`,
    s386eca8362ff6155: `如果沒有分享圖標，請點擊更多`,
    s4e1e10a6ca408245: `點擊「添加到主屏幕」`,
    s6196153c4b0c1ea0: `安裝`,
    s633502f7cff4f847: `打開您的瀏覽器菜單`,
    s681e399d63311fba: `顯示圖庫`,
    s7f0591f08e318eda: `在分享菜單中點擊更多`,
    s8114bd55cae5a22b: `點選添加到Dock欄`,
    s922329d6f6213590: `添加到Dock欄`,
    s9af56bf005b49c74: `向下滾動到「添加到主屏幕」`,
    sa5ef80b4bb9b39f8: `簡短資訊`,
    sba52286c21552a4e: `在您的裝置上安裝它，以獲得更豐富的體驗和便捷訪問。`,
    sc16e00a7a8b2fde2: `返回`,
    scdaf4bbff76674c8: `將App加入主畫面`,
    se0e473adfda8066c: `在您的主要瀏覽器中打開`,
    se740f75b95a51807: `將其加入你的Dock欄，以獲得更豐富的體驗和便捷訪問。`,
    sfea652f6580ff086: `此網站具有應用程式功能。`
  },
  Oa = {
    s182ab2d6c997515f: `将其添加到主屏幕，以享受更丰富的体验并便于访问。`,
    s224cbcec014ef6b5: `点击导航栏中的“分享”按钮`,
    s37a9e8aec5713460: `更多`,
    s386eca8362ff6155: `如果没有分享图标，请点击更多`,
    s4e1e10a6ca408245: `轻触“添加到主屏幕”`,
    s6196153c4b0c1ea0: `安装`,
    s633502f7cff4f847: `打开浏览器菜单`,
    s681e399d63311fba: `显示图库`,
    s7f0591f08e318eda: `在分享菜单中点击更多`,
    s8114bd55cae5a22b: `点击“添加到程序坞”`,
    s922329d6f6213590: `添加到程序坞`,
    s9af56bf005b49c74: `向下滚动至“添加到主屏幕”`,
    sa5ef80b4bb9b39f8: `收起`,
    sba52286c21552a4e: `在您的设备上安装，以享受更丰富的体验并便于访问。`,
    sc16e00a7a8b2fde2: `返回`,
    scdaf4bbff76674c8: `添加到主屏幕`,
    se0e473adfda8066c: `在您的主浏览器中打开`,
    se740f75b95a51807: `将其添加到您的程序坞，以享受更全面的体验并便于访问。`,
    sfea652f6580ff086: `此网站具备 App 功能特性。`
  },
  ka = {
    s182ab2d6c997515f: `Aggiungilo alla schermata principale per un'esperienza più completa e un accesso facile.`,
    s224cbcec014ef6b5: `Premi Condividi nella barra di navigazione`,
    s37a9e8aec5713460: `Più`,
    s386eca8362ff6155: `Premi Altro se non c'è l'icona Condividi`,
    s4e1e10a6ca408245: `Tocca "Aggiungi alla schermata principale"`,
    s6196153c4b0c1ea0: `Installa`,
    s633502f7cff4f847: `Apri il menu del tuo browser`,
    s681e399d63311fba: `Mostra galleria`,
    s7f0591f08e318eda: `Premi Altro nel menu Condividi`,
    s8114bd55cae5a22b: `Premi Aggiungi al Dock`,
    s922329d6f6213590: `Aggiungi al Dock`,
    s9af56bf005b49c74: `Scorri verso il basso fino a "Aggiungi alla schermata principale"`,
    sa5ef80b4bb9b39f8: `Meno`,
    sba52286c21552a4e: `Installalo sul tuo dispositivo per un'esperienza più completa e un accesso facile.`,
    sc16e00a7a8b2fde2: `Indietro`,
    scdaf4bbff76674c8: `Aggiungi alla schermata principale`,
    se0e473adfda8066c: `Apri nel tuo browser principale`,
    se740f75b95a51807: `Aggiungilo al Dock per un'esperienza più completa e un accesso facile.`,
    sfea652f6580ff086: `Questo sito ha funzionalità di app.`
  },
  Aa = {
    s182ab2d6c997515f: `Přidejte jej na plochu pro rozšířené využití a snadný přístup.`,
    s224cbcec014ef6b5: `Stiskněte tlačítko Sdílet na navigačním panelu`,
    s37a9e8aec5713460: `Více`,
    s386eca8362ff6155: `Stiskněte Více, pokud není ikona Sdílet`,
    s4e1e10a6ca408245: `Klepněte na "Přidat na plochu"`,
    s6196153c4b0c1ea0: `Nainstalovat`,
    s633502f7cff4f847: `Otevřete nabídku prohlížeče`,
    s681e399d63311fba: `Zobrazit galerii`,
    s7f0591f08e318eda: `Stiskněte Více v menu Sdílet`,
    s8114bd55cae5a22b: `Stiskněte Přidat do Docku`,
    s922329d6f6213590: `Přidat do Docku`,
    s9af56bf005b49c74: `Projděte dolů k "Přidat na plochu"`,
    sa5ef80b4bb9b39f8: `Méně`,
    sba52286c21552a4e: `Nainstalujte si jej na své zařízení pro rozšířené využití a snadný přístup.`,
    sc16e00a7a8b2fde2: `Zpět`,
    scdaf4bbff76674c8: `Přidat na plochu`,
    se0e473adfda8066c: `Otevřete v hlavním prohlížeči`,
    se740f75b95a51807: `Přidejte jej do svého Docku pro rozšířené využití a snadný přístup.`,
    sfea652f6580ff086: `Tento web má funkce aplikace.`
  },
  ja = {
    s182ab2d6c997515f: `Legg den til på Hjem-skjermen din for å få en bedre brukeropplevelse og raskere tilgang.`,
    s224cbcec014ef6b5: `Trykk på Del-knappen i navigasjonslinjen`,
    s37a9e8aec5713460: `Mer`,
    s386eca8362ff6155: `Trykk på Mer hvis det ikke er noe delingsikon`,
    s4e1e10a6ca408245: `Trykk på "Legg til på Hjem-skjerm"`,
    s6196153c4b0c1ea0: `Installer`,
    s633502f7cff4f847: `Åpne menyen i nettleseren din`,
    s681e399d63311fba: `Vis galleri`,
    s7f0591f08e318eda: `Trykk på Mer i delingsmenyen`,
    s8114bd55cae5a22b: `Velg Legg til i Dock`,
    s922329d6f6213590: `Legg til i Dock`,
    s9af56bf005b49c74: `Rull ned til «Legg til på Hjem-skjerm»`,
    sa5ef80b4bb9b39f8: `Mindre`,
    sba52286c21552a4e: `Installer den på enheten din for å få en bedre brukeropplevelse og raskere tilgang.`,
    sc16e00a7a8b2fde2: `Tilbake`,
    scdaf4bbff76674c8: `Legg til på Hjem-skjerm`,
    se0e473adfda8066c: `Åpne i hovednettleseren din`,
    se740f75b95a51807: `Legg den til i Docken din for å få en bedre brukeropplevelse og raskere tilgang.`,
    sfea652f6580ff086: `Denne siden har app-funksjonalitet.`
  },
  Ma = {
    s182ab2d6c997515f: `Adicione à Tela de Início para uma melhor experiência e mais fácil acesso.`,
    s224cbcec014ef6b5: `Pressione Compartilhar na barra de endereço`,
    s37a9e8aec5713460: `Mais`,
    s386eca8362ff6155: `Pressione Mais se não houver ícone de Compartilhar`,
    s4e1e10a6ca408245: `Toque em "Adicionar à Tela de Início"`,
    s6196153c4b0c1ea0: `Instalar`,
    s633502f7cff4f847: `Abra o menu do seu navegador`,
    s681e399d63311fba: `Mostrar Galeria`,
    s7f0591f08e318eda: `Pressione Mais no menu de Compartilhar`,
    s8114bd55cae5a22b: `Pressione Adicionar ao Dock`,
    s922329d6f6213590: `Adicionar ao Dock`,
    s9af56bf005b49c74: `Role para baixo até "Adicionar à Tela de Início"`,
    sa5ef80b4bb9b39f8: `Menos`,
    sba52286c21552a4e: `Instale no dispositivo para uma melhor experiência e mais fácil acesso.`,
    sc16e00a7a8b2fde2: `Voltar`,
    scdaf4bbff76674c8: `Adicionar à Tela de Início`,
    se0e473adfda8066c: `Abra no seu navegador principal`,
    se740f75b95a51807: `Adicione ao Dock para uma melhor experiência e mais fácil acesso.`,
    sfea652f6580ff086: `Este site possui funcionalidade de aplicativo.`
  },
  Na = {
    s182ab2d6c997515f: `ホーム画面に追加して、幅広い体験と簡単なアクセスを実現してください。`,
    s224cbcec014ef6b5: `ナビゲーションバーで共有を押す`,
    s37a9e8aec5713460: `展開`,
    s386eca8362ff6155: `共有アイコンがない場合は「詳細」を押す`,
    s4e1e10a6ca408245: `「ホーム画面に追加」をタップする`,
    s6196153c4b0c1ea0: `インストール`,
    s633502f7cff4f847: `ブラウザメニューを開く`,
    s681e399d63311fba: `ギャラリーを表示`,
    s7f0591f08e318eda: `共有メニューで「詳細」を押す`,
    s8114bd55cae5a22b: `「Dockに追加」を押す`,
    s922329d6f6213590: `Dockに追加`,
    s9af56bf005b49c74: `「ホーム画面に追加」までスクロールする`,
    sa5ef80b4bb9b39f8: `折りたたむ`,
    sba52286c21552a4e: `デバイスにインストールすることで、より充実した体験と簡単なアクセスを実現できます。`,
    sc16e00a7a8b2fde2: `戻る`,
    scdaf4bbff76674c8: `ホーム画面に追加`,
    se0e473adfda8066c: `メインブラウザで開く`,
    se740f75b95a51807: `ドックに追加して、幅広い体験と簡単なアクセスを実現してください。`,
    sfea652f6580ff086: `このサイトはアプリ機能があります。`
  },
  Pa = {
    s182ab2d6c997515f: `Lägg till på hemskärmen för att få en bättre användarupplevelse och enklare åtkomst.`,
    s224cbcec014ef6b5: `Tryck på Dela-knappen i verktygsfältet`,
    s37a9e8aec5713460: `Mer`,
    s386eca8362ff6155: `Tryck på Mer om det inte finns någon delningsikon`,
    s4e1e10a6ca408245: `Tryck på "Lägg till på hemskärmen"`,
    s6196153c4b0c1ea0: `Installera`,
    s633502f7cff4f847: `Öppna din webbläsares meny`,
    s681e399d63311fba: `Visa galleri`,
    s7f0591f08e318eda: `Tryck på Mer i delningsmenyn`,
    s8114bd55cae5a22b: `Välj Lägg till i Dock`,
    s922329d6f6213590: `Lägg till i Dock`,
    s9af56bf005b49c74: `Scrolla ner till "Lägg till på hemskärmen"`,
    sa5ef80b4bb9b39f8: `Mindre`,
    sba52286c21552a4e: `Installera den på din enhet för att få en bättre användarupplevelse och enklare åtkomst.`,
    sc16e00a7a8b2fde2: `Tillbaka`,
    scdaf4bbff76674c8: `Lägg till på hemskärmen`,
    se0e473adfda8066c: `Öppna i din huvudsakliga webbläsare`,
    se740f75b95a51807: `Lägg till i Dock för att få en bättre användarupplevelse och enklare åtkomst.`,
    sfea652f6580ff086: `Denna webbsajt har app-funktionalitet.`
  },
  Fa = {
    s182ab2d6c997515f: `더 많은 기능과 쉬운 접근을 위해 홈 화면에 추가해주세요.`,
    s224cbcec014ef6b5: `내비게이션 바에서 공유 버튼 누르기`,
    s37a9e8aec5713460: `더보기`,
    s386eca8362ff6155: `공유 아이콘이 없으면 더보기 누르기`,
    s4e1e10a6ca408245: `"홈 화면에 추가" 탭하기`,
    s6196153c4b0c1ea0: `설치`,
    s633502f7cff4f847: `브라우저 메뉴 열기`,
    s681e399d63311fba: `갤러리 표시`,
    s7f0591f08e318eda: `공유 메뉴에서 더보기 누르기`,
    s8114bd55cae5a22b: `Dock에 추가 버튼 누르기`,
    s922329d6f6213590: `Dock에 추가`,
    s9af56bf005b49c74: `"홈 화면에 추가"로 스크롤하기`,
    sa5ef80b4bb9b39f8: `닫기`,
    sba52286c21552a4e: `더 많은 기능과 쉬운 접근을 위해 기기에 설치해주세요.`,
    sc16e00a7a8b2fde2: `뒤로`,
    scdaf4bbff76674c8: `홈 화면에 추가`,
    se0e473adfda8066c: `주 브라우저에서 열기`,
    se740f75b95a51807: `더 많은 기능과 쉬운 접근을 위해 Dock에 추가해주세요.`,
    sfea652f6580ff086: `이 사이트는 앱 기능을 가지고 있습니다.`
  },
  Ia = {
    s182ab2d6c997515f: `បន្ថែមវាទៅកាន់ផ្ទាំងអេក្រង់ដើមដើម្បីទទួលបាននូវបទពិសោធន៍កាន់តែល្អនិងងាយស្រួលប្រើ។`,
    s224cbcec014ef6b5: `ចុចលើ ប៊ូតុងចែករំលែក នៅក្នុងរបារទិសដៅ`,
    s37a9e8aec5713460: `បង្ហាញបន្ថែម`,
    s386eca8362ff6155: `ចុចលើ បន្ថែម ប្រសិនបើគ្មានរូបសញ្ញា ចែករំលែក`,
    s4e1e10a6ca408245: `ចុចលើ "បន្ថែមទៅកាន់ផ្ទាំងអេក្រង់ដើម"`,
    s6196153c4b0c1ea0: `តំឡើង`,
    s633502f7cff4f847: `បើកម៉ឺនុយកម្មវិធីរុករករបស់អ្នក`,
    s681e399d63311fba: `បង្ហាញវិចិត្រសាល`,
    s7f0591f08e318eda: `ចុចលើ បន្ថែម នៅក្នុងម៉ឺនុយ ចែករំលែក`,
    s8114bd55cae5a22b: `ចុចលើ បន្ថែមទៅកាន់ Dock`,
    s922329d6f6213590: `បន្ថែមទៅកាន់ Dock`,
    s9af56bf005b49c74: `អូសចុះទៅកាន់ "បន្ថែមទៅផ្ទាំងអេក្រង់ដើម"`,
    sa5ef80b4bb9b39f8: `បង្ហាញតិច`,
    sba52286c21552a4e: `តំឡើងវានៅលើឧបករណ៍របស់អ្នកដើម្បីទទួលបាននូវបទពិសោធន៍កាន់តែល្អនិងងាយស្រួលប្រើ។`,
    sc16e00a7a8b2fde2: `ត្រឡប់ក្រោយ`,
    scdaf4bbff76674c8: `បន្ថែមទៅកាន់ផ្ទាំងអេក្រង់ដើម`,
    se0e473adfda8066c: `បើកនៅក្នុងកម្មវិធីរុករកសំខាន់របស់អ្នក`,
    se740f75b95a51807: `បន្ថែមវាទៅកាន់ Dock ដើម្បីទទួលបាននូវបទពិសោធន៍កាន់តែល្អនិងងាយស្រួលប្រើ។`,
    sfea652f6580ff086: `គេហទំព័រនេះមានមុខងារជាកម្មវិធី។`
  },
  La = {
    s182ab2d6c997515f: `برای تجربه گسترده و دسترسی آسان آن را به صفحه اصلی خود اضافه کنید.`,
    s224cbcec014ef6b5: `در نوار پایین دکمه (Share) را  بزنید`,
    s37a9e8aec5713460: `بیشتر`,
    s386eca8362ff6155: `اگر آیکون اشتراک‌گذاری وجود ندارد، روی بیشتر فشار دهید`,
    s4e1e10a6ca408245: `روی "Add to Home screen" ضربه بزنید`,
    s6196153c4b0c1ea0: `نصب`,
    s633502f7cff4f847: `مرورگر خود را باز کنید`,
    s681e399d63311fba: `نمایش گالری`,
    s7f0591f08e318eda: `در منوی اشتراک‌گذاری روی بیشتر فشار دهید`,
    s8114bd55cae5a22b: `(Add to Dock) را انتخاب کنید `,
    s922329d6f6213590: `افزودن به (Dock)`,
    s9af56bf005b49c74: `به پایین اسکرول کنید تا به "Add to Home Screen" برسید`,
    sa5ef80b4bb9b39f8: `کمتر`,
    sba52286c21552a4e: `برای تجربه گسترده و دسترسی آسان آن را بر روی دستگاه خود نصب کنید.`,
    sc16e00a7a8b2fde2: `بازگشت`,
    scdaf4bbff76674c8: `افزودن به (Home Screen)`,
    se0e473adfda8066c: `در مرورگر اصلی خود باز کنید`,
    se740f75b95a51807: `برای تجربه گسترده و دسترسی آسان آن را به Dock خود اضافه کنید.`,
    sfea652f6580ff086: ` این سایت دارای قابلیت اپلیکیشن است. `
  },
  Ra = {
    s182ab2d6c997515f: `Tilføj den til din hjemmeskærm for en bedre oplevelse og nem adgang.`,
    s224cbcec014ef6b5: `Tryk på Del-knappen i navigationslinjen`,
    s37a9e8aec5713460: `Mere`,
    s386eca8362ff6155: `Tryk på Mere, hvis der ikke er noget Del-ikon`,
    s4e1e10a6ca408245: `Tryk på "Tilføj til hjemmeskærm"`,
    s6196153c4b0c1ea0: `Installer`,
    s633502f7cff4f847: `Åbn din browsermenu`,
    s681e399d63311fba: `Vis galleri`,
    s7f0591f08e318eda: `Tryk på Mere i Del-menuen`,
    s8114bd55cae5a22b: `Vælg Tilføj til Dock`,
    s922329d6f6213590: `Tilføj til Dock`,
    s9af56bf005b49c74: `Rul ned til "Tilføj til hjemmeskærm"`,
    sa5ef80b4bb9b39f8: `Mindre`,
    sba52286c21552a4e: `Installer den på din enhed for en bedre oplevelse og nem adgang.`,
    sc16e00a7a8b2fde2: `Tilbage`,
    scdaf4bbff76674c8: `Tilføj til hjemmeskærm`,
    se0e473adfda8066c: `Åbn i din primære browser`,
    se740f75b95a51807: `Tilføj den til din Dock for en bedre oplevelse og nem adgang.`,
    sfea652f6580ff086: `Denne side har app-funktionalitet.`
  },
  za = {
    s182ab2d6c997515f: `Thêm nó vào màn hình chính của bạn để có trải nghiệm phong phú hơn và truy cập dễ dàng hơn.`,
    s224cbcec014ef6b5: `Nhấp vào nút "Chia sẻ" trên thanh điều hướng`,
    s37a9e8aec5713460: `Thêm`,
    s386eca8362ff6155: `Nhấn Thêm nếu không có biểu tượng Chia sẻ`,
    s4e1e10a6ca408245: `Nhấn vào "Thêm vào Màn hình chính"`,
    s6196153c4b0c1ea0: `Cài đặt`,
    s633502f7cff4f847: `Mở menu trình duyệt của bạn`,
    s681e399d63311fba: `Hiển thị thư viện`,
    s7f0591f08e318eda: `Nhấn Thêm trong menu Chia sẻ`,
    s8114bd55cae5a22b: `Nhấp vào "Thêm vào Dock"`,
    s922329d6f6213590: `Thêm vào Dock`,
    s9af56bf005b49c74: `Kéo đến mục "Thêm vào Màn hình chính"`,
    sa5ef80b4bb9b39f8: `Thu gọn`,
    sba52286c21552a4e: `Cài đặt trên thiết bị của bạn để có trải nghiệm phong phú hơn và truy cập dễ dàng.`,
    sc16e00a7a8b2fde2: `Quay lại`,
    scdaf4bbff76674c8: `Thêm vào màn hình chính`,
    se0e473adfda8066c: `Mở trình duyệt chính của bạn`,
    se740f75b95a51807: `Thêm nó vào Dock của bạn để có trải nghiệm toàn diện hơn và truy cập dễ dàng hơn.`,
    sfea652f6580ff086: `Trang web này có cả chức năng đặc trưng ứng dụng.`
  },
  Ba = {
    s182ab2d6c997515f: `Adja hozzá a kezdőképernyőjéhez a teljes élmény és a könnyű hozzáférés érdekében.`,
    s224cbcec014ef6b5: `Nyomja meg a Megosztás gombot a navigációs sávban`,
    s37a9e8aec5713460: `Több`,
    s386eca8362ff6155: `Nyomja meg a Több gombot, ha nincs Megosztás ikon`,
    s4e1e10a6ca408245: `Koppintson a "Hozzáadás a kezdőképernyőhöz" lehetőségre`,
    s6196153c4b0c1ea0: `Telepítés`,
    s633502f7cff4f847: `Nyissa meg a böngészője menüjét`,
    s681e399d63311fba: `Galéria megjelenítése`,
    s7f0591f08e318eda: `Nyomja meg a Több gombot a Megosztás menüben`,
    s8114bd55cae5a22b: `Nyomja meg a Hozzáadás a Dock-hoz gombot`,
    s922329d6f6213590: `Hozzáadás a Dock-hoz`,
    s9af56bf005b49c74: `Görgessen le a "Hozzáadás a kezdőképernyőhöz" lehetőséghez`,
    sa5ef80b4bb9b39f8: `Kevesebb`,
    sba52286c21552a4e: `Telepítse eszközére a teljes élmény és a könnyű hozzáférés érdekében.`,
    sc16e00a7a8b2fde2: `Vissza`,
    scdaf4bbff76674c8: `Hozzáadás a kezdőképernyőhöz`,
    se0e473adfda8066c: `Nyissa meg a fő böngészőjében`,
    se740f75b95a51807: `Adja hozzá a Dock-hoz a teljes élmény és a könnyű hozzáférés érdekében.`,
    sfea652f6580ff086: `Ez az oldal alkalmazásfunkcióval rendelkezik.`
  },
  Va = {
    s182ab2d6c997515f: `Pridajte ju na domovskú obrazovku pre rozšírené využitie a jednoduchý prístup.`,
    s224cbcec014ef6b5: `Stlačte Zdieľať na navigačnom paneli`,
    s37a9e8aec5713460: `Viac`,
    s386eca8362ff6155: `Stlačte Viac, ak nevidíte ikonu Zdieľať`,
    s4e1e10a6ca408245: `Klepnite na "Pridať na domovskú obrazovku"`,
    s6196153c4b0c1ea0: `Inštalovať`,
    s633502f7cff4f847: `Otvorte ponuku prehliadača`,
    s681e399d63311fba: `Zobraziť galériu`,
    s7f0591f08e318eda: `Stlačte Viac v menu Zdieľať`,
    s8114bd55cae5a22b: `Stlačte Pridať do Docku`,
    s922329d6f6213590: `Pridať do Docku`,
    s9af56bf005b49c74: `Prejdite nadol k "Pridať na domovskú obrazovku"`,
    sa5ef80b4bb9b39f8: `Menej`,
    sba52286c21552a4e: `Nainštalujte si ju na svoje zariadenie pre rozšírené využitie a jednoduchý prístup.`,
    sc16e00a7a8b2fde2: `Späť`,
    scdaf4bbff76674c8: `Pridať na domovskú obrazovku`,
    se0e473adfda8066c: `Otvorte v hlavnom prehliadači`,
    se740f75b95a51807: `Pridajte ju do Docku pre rozšírené využitie a jednoduchý prístup.`,
    sfea652f6580ff086: `Táto stránka má funkcie aplikácie.`
  },
  Ha = {
    s182ab2d6c997515f: `Afegeix-lo a la teva pantalla d'inici per a una àmplia experiència i fàcil accés.`,
    s224cbcec014ef6b5: `Premeu comparteix a la barra de navegació`,
    s37a9e8aec5713460: `Més`,
    s386eca8362ff6155: `Premeu "Més" si no hi ha icona de Compartir`,
    s4e1e10a6ca408245: `Toca "Afegeix a la pantalla d'inici"`,
    s6196153c4b0c1ea0: `Instal·la`,
    s633502f7cff4f847: `Obre el menú del navegador`,
    s681e399d63311fba: `Mostra la galeria`,
    s7f0591f08e318eda: `Premeu "Més" al menú de Compartir`,
    s8114bd55cae5a22b: `Premeu "Afegeix al Dock"`,
    s922329d6f6213590: `Afegeix al Dock`,
    s9af56bf005b49c74: `Desplaça't cap avall fins a "Afegeix a la pantalla d'inici"`,
    sa5ef80b4bb9b39f8: `Menys`,
    sba52286c21552a4e: `Instal·la'l al teu dispositiu per a una àmplia experiència i fàcil accés.`,
    sc16e00a7a8b2fde2: `Enrere`,
    scdaf4bbff76674c8: `Afegeix a pantalla d'inici`,
    se0e473adfda8066c: `Obre al navegador principal`,
    se740f75b95a51807: `Afegeix-lo al teu Dock per a una àmplia experiència i fàcil accés.`,
    sfea652f6580ff086: `Aquest lloc té funcionalitats d'aplicació.`
  },
  Ua = {
    s182ab2d6c997515f: `הוסיפו למסך הבית לחוויה מקיפה וגישה קלה.`,
    s224cbcec014ef6b5: `לחצו על שיתוף בסרגל הניווט`,
    s37a9e8aec5713460: `עוד`,
    s386eca8362ff6155: `לחצו על עוד אם אין סמל שיתוף`,
    s4e1e10a6ca408245: `הקישו על "הוספה למסך הבית"`,
    s6196153c4b0c1ea0: `התקנה`,
    s633502f7cff4f847: `פתחו את תפריט הדפדפן`,
    s681e399d63311fba: `הצג גלריה`,
    s7f0591f08e318eda: `לחצו על עוד בתפריט שיתוף`,
    s8114bd55cae5a22b: `לחצו על הוספה ל-Dock`,
    s922329d6f6213590: `הוסיפו ל-Dock`,
    s9af56bf005b49c74: `גללו למטה עד "הוספה למסך הבית"`,
    sa5ef80b4bb9b39f8: `הסתרת גלריה`,
    sba52286c21552a4e: `התקינו במכשירכם לחוויה מקיפה וגישה קלה.`,
    sc16e00a7a8b2fde2: `חזרה`,
    scdaf4bbff76674c8: `הוספה למסך הבית`,
    se0e473adfda8066c: `פתחו בדפדפן הראשי שלכם`,
    se740f75b95a51807: `הוסיפו ל-Dock לחוויה מקיפה וגישה קלה.`,
    sfea652f6580ff086: `לאתר זה יש פונקציונליות של אפליקציה.`
  },
  Wa = new Map([
    [`bg`, bi],
    [`ru`, xi],
    [`tr`, Si],
    [`de`, Ci],
    [`es`, wi],
    [`nl`, Ti],
    [`el`, Ei],
    [`fr`, Di],
    [`sr`, Oi],
    [`pl`, ki],
    [`uk`, Ai],
    [`zh-HK`, ji],
    [`zh-CN`, Mi],
    [`it`, Ni],
    [`cs`, Pi],
    [`no`, Fi],
    [`pt`, Ii],
    [`ja`, Li],
    [`sv`, Ri],
    [`ko`, zi],
    [`km`, Bi],
    [`fa`, Vi],
    [`da`, Hi],
    [`vi`, Ui],
    [`hu`, Wi],
    [`sk`, Gi],
    [`ca-ES`, Ki],
    [`he`, qi]
  ]),
  { getLocale: Ga, setLocale: Ka } =
    ((qa = { sourceLocale: `en`, targetLocales: ha, loadLocale: async (e) => Wa.get(e) }),
    (function (e) {
      if (Xi) throw Error(`lit-localize can only be configured once`)
      ;((K = e), (Xi = !0))
    })((e, t) => ia(ua, e, t)),
    (da = sa = qa.sourceLocale),
    (ca = new Set(qa.targetLocales)),
    ca.add(qa.sourceLocale),
    (la = qa.loadLocale),
    { getLocale: pa, setLocale: ma }),
  qa,
  Ja = class {
    constructor() {
      ;((this.icons = [{ src: `` }]),
        (this.screenshots = void 0),
        (this.short_name = `PWA`),
        (this.name = `Progressive web application`),
        (this.description = `Progressive web application`))
    }
  },
  Ya = fr`.gallery{position:relative;--scrollbar-background-color:#fff;--scrollbar-thumb-color:rgb(146, 146, 146);--scrollbar-thumb-hover-color:rgb(100, 100, 100);--nav-btn-background-color:#fff;--nav-btn-fill-color:#141414}.gallery .gallery_scroller{scroll-snap-type:x mandatory;overflow-x:auto;overflow-y:hidden;display:flex;align-items:center;padding:10px 13px;padding-bottom:10px;margin:0 10px;-webkit-overflow-scrolling:touch}.gallery .gallery_scroller img{border-radius:6px;max-height:min(45vh,500px);box-shadow:0 3px 10px 0 rgba(0,0,0,.15);scroll-snap-align:center;scroll-snap-stop:always;position:relative}.gallery .gallery_scroller img+img{margin-inline-start:15px}.gallery .gallery_scroller::-webkit-scrollbar{width:4px;height:2px}.gallery .gallery_scroller::-webkit-scrollbar-thumb{background:var(--scrollbar-thumb-color);border-radius:4px}.gallery .gallery_scroller::-webkit-scrollbar-thumb:hover{background:var(--scrollbar-thumb-hover-color)}.gallery .gallery_scroller::-webkit-scrollbar-track{background:var(--scrollbar-background-color);border-radius:4px}.gallery .gallery_scroller .scroller_wrap{display:flex;flex-direction:row;padding-inline-end:13px}.gallery .btn{position:absolute;display:flex;align-items:center;-webkit-user-select:none;user-select:none;top:50%;transform:translateY(-50%);height:30px;width:30px;border-radius:50%;background-color:var(--nav-btn-background-color);box-shadow:rgba(0,0,0,.3) 2px 4px 4px 1px;background-repeat:no-repeat;opacity:.8;z-index:1}.gallery .btn.prev{left:5px}.gallery .btn.prev svg{margin-left:4px}.gallery .btn.next{right:5px}.gallery .btn.next svg{transform:rotate(180deg);margin-left:6px}.gallery .btn:hover{box-shadow:rgba(0,0,0,.5) 2px 4px 4px 1px;cursor:pointer;opacity:1}.gallery .btn svg{width:20px;height:20px;margin:0 auto}.gallery .btn svg path{fill:var(--nav-btn-fill-color)}.gallery.apple_desktop{--scrollbar-background-color:rgba(0, 0, 0, 0.1);--scrollbar-thumb-color:rgb(100, 100, 100);--scrollbar-thumb-hover-color:rgba(0, 0, 0, 0.85)}.gallery.apple_desktop .gallery_scroller{margin:0;padding-top:15px}.gallery.apple_desktop .btn{height:26px;width:26px;box-shadow:rgba(0,0,0,.3) 0 2px 2px 1px}.gallery.apple_desktop .btn:hover{box-shadow:rgba(0,0,0,.3) 0 2px 2px 1px}.gallery.apple_desktop .btn:active{filter:brightness(95%)}.gallery.apple_desktop .btn:active .svg{filter:brightness(110%)}.gallery.apple_desktop .btn svg{width:12px;height:auto;opacity:1}.gallery.apple_desktop .btn svg{margin-inline-start:7px}.gallery.apple_mobile .btn.prev svg{margin-inline-start:7px}.gallery.apple_mobile .btn svg{width:16px;height:auto}.gallery.apple_desktop .btn,.gallery.apple_mobile .btn{opacity:1}@media(hover:none)and (pointer:coarse){.gallery .btn.next,.gallery .btn.prev{display:none}.gallery_scroller::-webkit-scrollbar{display:none}}@media(prefers-color-scheme:dark){.gallery{--scrollbar-background-color:#424242;--nav-btn-background-color:#555555;--nav-btn-fill-color:#fff}.gallery.apple_desktop{--scrollbar-thumb-color:var(--nav-btn-fill-color);--scrollbar-background-color:var(--nav-btn-background-color);--scrollbar-thumb-hover-color:var(--nav-btn-fill-color)}.gallery.apple_desktop .btn:active{filter:brightness(110%)}.gallery.apple_desktop .btn:active .svg{filter:brightness(90%)}}`,
  Xa = (e, t, n) => {
    let r = new CustomEvent(t, { detail: { message: n } })
    e.dispatchEvent(r)
  },
  Y = class {
    static isAppleMobile() {
      return !!(
        navigator.userAgent.match(/Mac/) &&
        navigator.maxTouchPoints &&
        navigator.maxTouchPoints > 2 &&
        `serviceWorker` in navigator
      )
    }
    static isAppleDesktop() {
      let e = navigator.userAgent.toLowerCase()
      if (navigator.maxTouchPoints || !e.match(/macintosh/)) return !1
      let t = /version\/(\d{2})\./.exec(e)
      if (!(t && t[1] && parseInt(t[1]) >= 17)) return !1
      let n = !!document.createElement(`audio`).canPlayType(`audio/wav; codecs="1"`),
        r = !!new OffscreenCanvas(1, 1).getContext(`webgl`)
      return n && r
    }
    static isAppleMobileNonSafari() {
      return !(!this.isAppleMobile() || !navigator.userAgent.match(/CriOS|EdgiOS/))
    }
    static isIPad() {
      return !(!navigator.userAgent.match(/iPad|Macintosh/) || !this.isAppleMobile())
    }
    static isApple26Plus() {
      return !!CSS.supports(`text-wrap`, `pretty`)
    }
    static getPageBackgroundColor() {
      let e = window.getComputedStyle(document.body).backgroundColor,
        t = window.getComputedStyle(document.documentElement).backgroundColor
      return t === `rgba(0, 0, 0, 0)` ? (e === `rgba(0, 0, 0, 0)` ? null : e) : t
    }
    static isAndroid() {
      return !!navigator.userAgent.toLowerCase().match(/android/)
    }
    static isAndroidFallback() {
      return !(!this.isAndroid() || `BeforeInstallPromptEvent` in window)
    }
    static deviceFormFactor() {
      return window.matchMedia(`(orientation: portrait)`).matches ? `narrow` : `wide`
    }
    static isStandalone() {
      return !!(
        window.matchMedia(`(display-mode: standalone)`).matches ||
        (`standalone` in navigator && !0 === navigator.standalone)
      )
    }
    static async getInstalledRelatedApps() {
      if (`getInstalledRelatedApps` in navigator)
        try {
          return await navigator.getInstalledRelatedApps().then((e) => e)
        } catch {}
      return []
    }
    static async isRelatedAppsInstalled() {
      return !!(await this.getInstalledRelatedApps()).length
    }
    static setStorageFlag(e, t, n = !1) {
      try {
        n ? localStorage.setItem(e, t.toString()) : sessionStorage.setItem(e, t.toString())
      } catch {}
    }
    static getStorageFlag(e) {
      try {
        return sessionStorage.getItem(e) === `true` || localStorage.getItem(e) === `true`
      } catch {
        return !1
      }
    }
    static eventInstalledSuccess(e) {
      Xa(e, `pwa-install-success-event`, `App install success (Chromium/Android only)`)
    }
    static eventInstalledFail(e) {
      Xa(e, `pwa-install-fail-event`, `App install failed (Chromium/Android only)`)
    }
    static eventUserChoiceResult(e, t) {
      Xa(e, `pwa-user-choice-result-event`, t)
    }
    static eventInstallAvailable(e) {
      Xa(e, `pwa-install-available-event`, `App install available`)
    }
    static eventInstallHowTo(e) {
      Xa(e, `pwa-install-how-to-event`, `App install instruction showed`)
    }
    static eventGallery(e) {
      Xa(e, `pwa-install-gallery-event`, `App install gallery showed`)
    }
    static normalizeManifestAssetUrls(e, t) {
      let n = new URL(t, document.location.href)
      ;[...(e.icons || []), ...(e.screenshots || [])].forEach((e) => {
        e.src = new URL(e.src, n).href
      })
    }
    static async fetchAndProcessManifest(e, t, n, r) {
      let i = new Ja(),
        a = null
      try {
        let t = await fetch(e)
        if (((a = await t.json()), !t.ok || !a || !Object.keys(a)))
          throw Error(`Manifest not found`)
        this.normalizeManifestAssetUrls(a, e)
      } catch {}
      return (
        (t = t || (a?.icons?.length ? a?.icons[0].src : i.icons?.[0].src) || ``),
        (n = n || (a ? a.short_name : i.short_name) || ``),
        (r = r || a?.description || i.description || ``),
        (i = a || i),
        { _manifest: i, icon: t, name: n, description: r }
      )
    }
  },
  Za = (e, t, n, r) => z`
        ${
          e
            ? z`
            <div id="paginated_gallery" class="gallery ${t}">
                <div class="gallery_scroller">
                    <div class="scroller_wrap">
                        ${e.filter((e) => !e.form_factor || e.form_factor === Y.deviceFormFactor()).map((e) => z`<img draggable="false" src='${e.src}' alt='${e.label || ``}'>`)}
                    </div>
                </div>
                <span class="btn prev" @click="${r}">
                    ${t == `default` ? z`<svg id="arrow-left" viewBox="0 0 96 96"><path d="M39.3756,48.0022l30.47-25.39a6.0035,6.0035,0,0,0-7.6878-9.223L26.1563,43.3906a6.0092,6.0092,0,0,0,0,9.2231L62.1578,82.615a6.0035,6.0035,0,0,0,7.6878-9.2231Z" fill="%23999" fill-rule="evenodd"/></svg>` : z`<svg id="arrow-left" viewBox="0 0 23.023 18.518"><path fill="currentColor" d="M0 9.253c0 .305.134.586.378.818l8.106 8.093c.244.232.5.342.793.342.598 0 1.075-.44 1.075-1.05 0-.293-.11-.586-.306-.769l-2.734-2.783-4.834-4.407-.256.598 3.93.244h15.442c.635 0 1.075-.451 1.075-1.086s-.44-1.087-1.075-1.087H6.152l-3.93.245.256.61 4.834-4.419 2.734-2.783a1.09 1.09 0 0 0 .306-.77C10.352.44 9.875 0 9.277 0c-.293 0-.549.098-.818.366L.38 8.436c-.247.23-.38.511-.38.816Z"/></svg>`}
                </span>
                <span class="btn next" @click="${n}">
                ${
                  t == `default`
                    ? z`
                        <svg height="15" width="15">
                            <use href="#arrow-left"></use>
                        </svg>
                    `
                    : z`<svg height="15" width="15">
                            <use href="#arrow-left"></use>
                        </svg>`
                }
                </span>
            </div>`
            : ``
        }`,
  Qa = function (e, t, n, r) {
    var i,
      a = arguments.length,
      o = a < 3 ? t : r === null ? (r = Object.getOwnPropertyDescriptor(t, n)) : r
    if (typeof Reflect == `object` && typeof Reflect.decorate == `function`)
      o = Reflect.decorate(e, t, n, r)
    else
      for (var s = e.length - 1; s >= 0; s--)
        (i = e[s]) && (o = (a < 3 ? i(o) : a > 3 ? i(t, n, o) : i(t, n)) || o)
    return (a > 3 && o && Object.defineProperty(t, n, o), o)
  },
  $a = function (e, t) {
    if (typeof Reflect == `object` && typeof Reflect.metadata == `function`)
      return Reflect.metadata(e, t)
  },
  eo = class extends U {
    constructor() {
      ;(super(...arguments),
        (this.screenshots = []),
        (this.theme = `default`),
        (this.rtl = !1),
        (this.getScrollElements = () => {
          let e = this.shadowRoot?.querySelector(`#paginated_gallery`)
          if (!e) return
          let t = e.querySelector(`.gallery_scroller`)
          if (!t) return
          let n = Array.from(t.querySelectorAll(`img`))
          return n.length === 0 ? void 0 : { scroller: t, items: n }
        }),
        (this.findCurrentItem = (e, t) => {
          let n = e.scrollLeft * (this.rtl ? -1 : 1)
          return (
            t.find(
              (e) => e.offsetWidth + e.offsetLeft * (this.rtl ? -1 : 1) >= n + e.offsetWidth / 2.5
            ) || null
          )
        }),
        (this.scrollToPage = (e) => {
          let t = this.getScrollElements()
          if (!t) return
          let { scroller: n, items: r } = t,
            i = this.findCurrentItem(n, r)
          if (!i) return
          let a = r.indexOf(i) + (e === `next` ? 1 : -1) * (this.rtl ? -1 : 1)
          a >= 0 &&
            a < r.length &&
            r[a].scrollIntoView({ behavior: `smooth`, block: `nearest`, inline: `center` })
        }),
        (this.scrollToNextPage = () => {
          this.scrollToPage(`next`)
        }),
        (this.scrollToPrevPage = () => {
          this.scrollToPage(`prev`)
        }),
        (this._init = () => {}))
    }
    static get styles() {
      return Ya
    }
    firstUpdated() {
      let e = this.getScrollElements()
      e &&
        setTimeout(() => {
          e.scroller.scrollTo({ top: 0, left: 0 })
        }, 300)
    }
    connectedCallback() {
      ;(super.connectedCallback(), this._init())
    }
    render() {
      return z`${Za(this.screenshots, this.theme, this.scrollToNextPage, this.scrollToPrevPage)}`
    }
  }
;(Qa([W({ type: Array }), $a(`design:type`, Array)], eo.prototype, `screenshots`, void 0),
  Qa([W(), $a(`design:type`, String)], eo.prototype, `theme`, void 0),
  Qa([W({ type: Boolean }), $a(`design:type`, Boolean)], eo.prototype, `rtl`, void 0),
  customElements.get(`pwa-gallery`) || customElements.define(`pwa-gallery`, eo))
var to = fr`.dialog-body .icon{display:flex;align-items:flex-start}.dialog-body .icon .icon-image{width:48px;height:48px;margin:0 auto;margin-top:10px;border-radius:6px}.dialog-body .about{display:grid;grid-template-rows:30px auto}.dialog-body .about .hostname,.dialog-body .about .name{padding:0 5px;overflow:hidden}.dialog-body .about .name{font-weight:500;font-size:18px;line-height:24px;margin-top:5px;align-items:flex-start;display:flex}.dialog-body .about .name label{text-overflow:ellipsis;word-break:break-all;white-space:nowrap;overflow:hidden}.dialog-body .about .hostname{font-size:13px;font-weight:400;opacity:.7;line-height:14px;overflow-x:hidden;text-overflow:ellipsis;text-align:start;word-break:break-all;white-space:nowrap}.dialog-body .about+hr{margin-top:10px}.dialog-body .description{font-weight:400;line-height:20px;grid-column:1/3;padding:0 6px;margin:10px 5px 5px;display:-webkit-box;-webkit-line-clamp:5;-webkit-box-orient:vertical;max-height:115px;overflow:hidden;overflow-y:auto;text-overflow:ellipsis;text-align:start}.dialog-body .app-description{font-size:13px;margin-bottom:10px}.dialog-body .app-description::-webkit-scrollbar{width:4px;height:4px}.dialog-body .app-description::-webkit-scrollbar-thumb{background:#929292;border-radius:4px}.dialog-body .app-description::-webkit-scrollbar-thumb:hover{background:#646464}.dialog-body .app-description::-webkit-scrollbar-track{background:var(--scrollbar-background-color);border-radius:4px}.dialog-body .install-description{font-size:14px}.dialog-body hr{height:1px;width:100%;grid-column:1/3;background-color:var(--border-bottom-color);border:none;margin:0}.dialog-body .action-buttons{display:grid;grid-template-columns:50% auto;grid-column-start:1;grid-column-end:3;gap:10px;padding:10px 10px}.dialog-body .action-buttons .primary{grid-column-start:2}.dialog-body .material-button{--text-color-primary:#eee;--text-color-secondary:#374fc6;--background-color-primary:#374fc6;--background-color-ripple:#eee;position:relative;display:inline-block;box-sizing:border-box;border:none;border-radius:6px;padding:0 16px;min-width:64px;height:36px;vertical-align:middle;text-align:center;text-overflow:ellipsis;text-transform:uppercase;box-shadow:0 3px 1px -2px rgba(0,0,0,.2),0 2px 2px 0 rgba(0,0,0,.14),0 1px 5px 0 rgba(0,0,0,.12);font-family:Roboto,"Segoe UI",BlinkMacSystemFont,system-ui,-apple-system;font-size:14px;font-weight:500;line-height:37px;overflow:hidden;outline:0;cursor:pointer;transition:box-shadow .2s}.dialog-body .material-button.primary{color:var(--text-color-primary);background-color:var(--background-color-primary)}.dialog-body .material-button.secondary{background-color:rgba(0,0,0,0);color:var(--text-color-secondary);box-shadow:none}.dialog-body .material-button.secondary::after,.dialog-body .material-button.secondary::before{background-color:var(--background-color-primary)}.dialog-body .material-button.secondary:active,.dialog-body .material-button.secondary:hover{box-shadow:none}.dialog-body .material-button.secondary.close{height:26px;min-width:26px;line-height:0;margin-inline-end:0;margin-inline-start:auto;padding:0;border-radius:50%}.dialog-body .material-button.secondary.close svg{width:16px;fill:var(--text-color-secondary)}.dialog-body .material-button.secondary.close::after{width:25px;height:25px;border-radius:50%}.dialog-body .material-button.secondary.close::before{border-radius:50%}.dialog-body .material-button::before{content:"";position:absolute;top:0;bottom:0;left:0;right:0;background-color:var(--background-color-ripple);opacity:0;transition:opacity .2s}.dialog-body .material-button::after{content:"";position:absolute;left:50%;top:50%;border-radius:50%;padding:50%;width:32px;height:32px;background-color:var(--background-color-ripple);opacity:0;transform:translate(-50%,-50%) scale(1);transition:opacity 1s,transform .5s}.dialog-body .material-button:active{box-shadow:0 5px 5px -3px rgba(0,0,0,.2),0 8px 10px 1px rgba(0,0,0,.14),0 3px 14px 2px rgba(0,0,0,.12)}.dialog-body .material-button:active::after{opacity:.32;transform:translate(-50%,-50%) scale(0);transition:transform 0s}.dialog-body pwa-gallery{grid-column:1/3;max-height:0;opacity:0;transition:opacity ease-in-out .5s,max-height .5s ease-in-out;overflow:hidden}@media(prefers-color-scheme:dark){.dialog-body .material-button{--text-color-primary:#1B222C;--text-color-secondary:#a7c7fa;--background-color-primary:#a7c7fa}}@media(hover:none)and (pointer:coarse){.dialog-body .description::-webkit-scrollbar{display:none}}`,
  no = fr`:host{grid-template-columns:1fr}:host .touch-header{height:30px;width:100%;padding-top:10px;box-sizing:border-box;cursor:grab}:host .touch-header:active{cursor:grabbing}:host .touch-header::before{content:"";width:40px;height:5px;border-radius:3px;background:var(--touch-header-color);margin:0 auto;display:block}:host .body-header{display:grid;grid-template-columns:max-content 1fr max-content;grid-gap:15px;padding:18px 20px;padding-top:0;border-bottom:1px solid var(--border-bottom-color)}:host .body-header .install{text-transform:capitalize;height:40px;min-width:50px;padding:0 23px;align-items:center;display:inline-flex;-webkit-tap-highlight-color:transparent;transition:min-width .2s,color .2s,background-color .2s,border-color .2s}:host .body-header .install .button-text,:host .body-header .install svg{margin:0 auto}:host .body-header .install .check-icon{display:none}:host .body-header .about{grid-template-rows:auto auto;grid-gap:6px}:host .body-header .about .name{padding:0;line-height:20px;font-size:16px}:host .body-header .about .hostname{font-size:14px;font-weight:400;opacity:.7;line-height:14px;overflow-x:hidden;text-overflow:ellipsis;word-break:break-all;white-space:nowrap;padding:0}:host .body-header .icon .icon-image{margin:0;width:45px;height:45px}:host .how-to-body{display:flex;flex-direction:column;gap:15px;max-height:0;overflow:hidden;padding:0 20px;opacity:0}:host .how-to-body .description-step{display:flex;gap:15px;margin-inline-start:2.5px;align-items:center}:host .how-to-body .description-step .svg-wrap{display:flex;flex-shrink:0;align-items:center;width:40px;height:40px;background-color:var(--touch-header-color);border-radius:50%}:host .how-to-body .description-step .svg-wrap svg{fill:var(--text-color-normal);margin:0 auto}:host .how-to-body .description-step .svg-wrap.add-icon svg{padding-right:1px}:host .how-to .description,:host .how-to ::slotted(pwa-gallery){max-height:0;padding-top:0;padding-bottom:0;overflow:hidden;opacity:0}:host .how-to .how-to-body{max-height:600px;padding-top:18px;padding-bottom:18px;opacity:1}:host .how-to .install{min-width:40px;padding:0;background:rgba(0,0,0,0);color:var(--text-color-normal);box-shadow:none;border:1px solid}:host .how-to .install .check-icon{display:inline;fill:var(--text-color-normal)}:host .how-to .install .button-text{display:none}:host .description{padding:15px 20px;margin:0;-webkit-line-clamp:6;max-height:150px;opacity:1}:host ::slotted(pwa-gallery){display:block;max-height:600px;padding-bottom:15px;opacity:1;transition:max-height 1.5s,opacity .8s,padding 1.5s}:host .description,:host .how-to-body{transition:max-height .2s,opacity .15s,padding .2s}:host .material-button{border-radius:20px}`,
  ro = (e, t, n, r, i, a) => z`
    <div class="dialog-body ${gi(((e = !1, t = !1) => ({ fallback: e, 'how-to': t }))(i, a))}">
        <div class="touch-header" id="touch-header"></div>
        <div class="body-header">
            <div class="icon">
                <img src="${n}" alt="icon" class="icon-image">
            </div>
            <div class="about">
                <div class="name">
                    <label>${e}</label>
                </div>
                <div class="hostname">${location.hostname}</div>
            </div>
            <button class="material-button primary install" @click='${r}'>
                <svg class="check-icon" height="24px" viewBox="0 -960 960 960" width="24px" fill=""><path d="M382-240 154-468l57-57 171 171 367-367 57 57-424 424Z"/></svg>
                <span class="button-text">${K(`Install`)}</span>
            </button>
        </div>
        <div class="how-to-body">
            <div class="description-step">
                <div class="svg-wrap">
                    <svg height="24" viewBox="0 -960 960 960" width="24" fill=""><path d="M480-160q-33 0-56.5-23.5T400-240q0-33 23.5-56.5T480-320q33 0 56.5 23.5T560-240q0 33-23.5 56.5T480-160Zm0-240q-33 0-56.5-23.5T400-480q0-33 23.5-56.5T480-560q33 0 56.5 23.5T560-480q0 33-23.5 56.5T480-400Zm0-240q-33 0-56.5-23.5T400-720q0-33 23.5-56.5T480-800q33 0 56.5 23.5T560-720q0 33-23.5 56.5T480-640Z"/></svg>
                </div>
                <div class="step-text">${K(`Open your browser menu`)}</div>
            </div>
            <div class="description-step">
                <div class="svg-wrap add-icon">
                    <svg height="24" viewBox="0 -960 960 960" width="24"><path d="M320-40q-33 0-56.5-23.5T240-120v-160h80v40h400v-480H320v40h-80v-160q0-33 23.5-56.5T320-920h400q33 0 56.5 23.5T800-840v720q0 33-23.5 56.5T720-40H320Zm0-120v40h400v-40H320ZM176-280l-56-56 224-224H200v-80h280v280h-80v-144L176-280Zm144-520h400v-40H320v40Zm0 0v-40 40Zm0 640v40-40Z"/></svg>
                </div>
                <div class="step-text">${K(`Tap "Add to Home screen"`)}</div>
            </div>
        </div>
        ${t ? z`<div class="description">${t}</div>` : ``}
        <slot></slot>
    </div>
    `,
  io = function (e, t, n, r) {
    var i,
      a = arguments.length,
      o = a < 3 ? t : r === null ? (r = Object.getOwnPropertyDescriptor(t, n)) : r
    if (typeof Reflect == `object` && typeof Reflect.decorate == `function`)
      o = Reflect.decorate(e, t, n, r)
    else
      for (var s = e.length - 1; s >= 0; s--)
        (i = e[s]) && (o = (a < 3 ? i(o) : a > 3 ? i(t, n, o) : i(t, n)) || o)
    return (a > 3 && o && Object.defineProperty(t, n, o), o)
  },
  ao = function (e, t) {
    if (typeof Reflect == `object` && typeof Reflect.metadata == `function`)
      return Reflect.metadata(e, t)
  },
  X = class extends U {
    constructor() {
      ;(super(...arguments),
        (this.props = { name: ``, description: ``, icon: `` }),
        (this.install = { handleEvent: () => {} }),
        (this.hideDialog = () => {}),
        (this.disableClose = !1),
        (this.fallback = !1),
        (this.howToRequested = !1),
        (this.toggleHowTo = { handleEvent: () => {} }),
        (this._callInstall = () => {
          if (this.fallback)
            return (
              this.toggleHowTo.handleEvent(),
              void setTimeout(() => this.setupAppearence(!0), 210)
            )
          this.install.handleEvent()
        }),
        (this._callHide = () => {
          ;(this.hideDialog(), this.setupAppearence())
        }),
        (this.bindedElement = null),
        (this._saveBodyStyle = document.body.style.overscrollBehaviorY),
        (this.dragMobileSheet = (e, t, n) => {
          if (!e || !t || !n) return null
          let r = 0,
            i = n.offsetHeight + n.offsetTop,
            a = (e) =>
              e.clientY ||
              (e.changedTouches && e.changedTouches.length ? e.changedTouches[0].clientY : 0),
            o = (e) => {
              ;(window.addEventListener(`mouseup`, s),
                window.addEventListener(`mousemove`, c),
                window.addEventListener(`touchend`, s),
                window.addEventListener(`touchmove`, c),
                e.preventDefault(),
                (r = a(e) - t.getBoundingClientRect().top),
                (document.body.style.overscrollBehaviorY = `none`))
            },
            s = (t) => {
              if (
                ((document.body.style.overscrollBehaviorY = this._saveBodyStyle),
                !this.disableClose && a(t) >= window.innerHeight - 25)
              )
                l(t, window.innerHeight + 50, !0)
              else if (window.innerHeight - a(t) > e.clientHeight / 2.5) {
                l(t, window.innerHeight - e.clientHeight)
                try {
                  !this.howToRequested && Y.eventGallery(this.getRootNode().host)
                } catch {}
              } else l(t, window.innerHeight - i - 35)
            },
            c = (t) => {
              let n = a(t)
              ;(this.disableClose && window.innerHeight - n < 70) ||
                n <= window.innerHeight - e.clientHeight + r ||
                (e.style.setProperty(`transition`, `none`),
                e.style.setProperty(`--translateY`, `translateY(${n - r}px)`))
            },
            l = (n, r, l) => {
              ;(window.removeEventListener(`mouseup`, s),
                window.removeEventListener(`mousemove`, c),
                window.removeEventListener(`touchend`, s),
                window.removeEventListener(`touchmove`, c),
                window.innerWidth >= 768 ||
                  (!r && a(n) >= window.innerHeight - i
                    ? e.style.setProperty(`--translateY`, `translateY(calc(100vh - ${i}px))`)
                    : e.style.setProperty(`--translateY`, `translateY(${(r || a(n)) + 35}px)`),
                  e.style.setProperty(
                    `transition`,
                    `transform 500ms cubic-bezier(0.4, 0, 0, 1) 0s`
                  ),
                  l &&
                    (t.removeEventListener(`mousedown`, o),
                    t.removeEventListener(`touchstart`, o),
                    setTimeout(this._callHide, 250))))
            }
          return (
            t.addEventListener(`mousedown`, o),
            t.addEventListener(`touchstart`, o, { passive: !1 }),
            l(new MouseEvent(`mouseup`), window.innerHeight - i - 35),
            { touchElement: t, listener: o }
          )
        }),
        (this.setupAppearence = (e) => {
          ;(this.bindedElement &&
            (this.bindedElement.touchElement.removeEventListener(
              `mousedown`,
              this.bindedElement.listener
            ),
            this.bindedElement.touchElement.removeEventListener(
              `touchstart`,
              this.bindedElement.listener
            )),
            (this.bindedElement = this.dragMobileSheet(
              this.parentElement,
              this.shadowRoot?.querySelector(`.dialog-body .touch-header`),
              this.shadowRoot?.querySelector(
                `.dialog-body ` + (e ? `.how-to-body` : `.body-header`)
              )
            )))
        }),
        (this._init = () => {
          ;(this.setupAppearence(), window.addEventListener(`resize`, () => this.setupAppearence()))
        }))
    }
    static get styles() {
      return [to, no]
    }
    firstUpdated() {
      this._init()
    }
    connectedCallback() {
      super.connectedCallback()
    }
    render() {
      return z`${ro(this.props.name, this.props.description, this.props.icon, this._callInstall, this.fallback, this.howToRequested)}`
    }
  }
;(io([W({ type: Object }), ao(`design:type`, Object)], X.prototype, `props`, void 0),
  io([W({ type: Object }), ao(`design:type`, Object)], X.prototype, `install`, void 0),
  io([W(), ao(`design:type`, Object)], X.prototype, `hideDialog`, void 0),
  io([W({ type: Boolean }), ao(`design:type`, Object)], X.prototype, `disableClose`, void 0),
  io([W({ type: Boolean }), ao(`design:type`, Object)], X.prototype, `fallback`, void 0),
  io([W({ type: Boolean }), ao(`design:type`, Object)], X.prototype, `howToRequested`, void 0),
  io([W({ type: Object }), ao(`design:type`, Object)], X.prototype, `toggleHowTo`, void 0),
  customElements.get(`pwa-bottom-sheet`) || customElements.define(`pwa-bottom-sheet`, X))
var oo = fr`#pwa-install-element{-webkit-user-select:none;user-select:none}#pwa-install-element .install-dialog{--text-color-normal:#212121;--background-color:#fff;--border-bottom-color:#DBDCDE;--scrollbar-background-color:#fff;font-family:Roboto,"Segoe UI",system-ui;position:fixed;display:inline-block;opacity:0;visibility:hidden;z-index:2147483001}#pwa-install-element .install-dialog.chrome{max-width:380px;width:90%;min-height:90px;margin:0 auto;right:150px;left:auto;background-color:var(--background-color);filter:drop-shadow(0 5px 15px rgba(0, 0, 0, .3));font-size:15px;color:var(--text-color-normal);border-radius:8px;top:-100px;transition:top .5s ease-in-out,opacity .8s ease-in-out,max-height .35s ease-in-out}#pwa-install-element .install-dialog.chrome.available{opacity:1;top:28px;visibility:visible}#pwa-install-element .install-dialog.chrome .dialog-body{display:grid;grid-template-columns:70px 1fr}#pwa-install-element .install-dialog.chrome.gallery pwa-gallery{transition:opacity .3s ease-in-out .2s,max-height .5s ease-in-out;max-height:70vh;opacity:1}#pwa-install-element .install-dialog.mobile{--touch-header-color:#DBDCE0;top:0;max-width:414px;width:100%;bottom:auto;left:0;right:0;transition:none;transform:translateY(100vh);border-radius:0;border-top-left-radius:15px;border-top-right-radius:15px;padding-bottom:35px}#pwa-install-element .install-dialog.mobile.available{--translateY:translateY(calc(100vh - 85px));opacity:1;top:0;visibility:visible;transform:var(--translateY)}@media(prefers-color-scheme:dark){#pwa-install-element .install-dialog{--text-color-normal:#eee;--background-color:#1e1e1e;--border-bottom-color:#404140;--scrollbar-background-color:#424242}#pwa-install-element .install-dialog.mobile{--touch-header-color:#3f403f}}@media(max-width:767px)and (min-height:495px){#pwa-install-element .install-dialog.chrome.mobile{display:inline-block}#pwa-install-element .install-dialog.chrome{display:none}}@media(min-width:768px),(max-height:495px){#pwa-install-element .install-dialog.chrome.mobile{display:none}#pwa-install-element .install-dialog.chrome{display:inline-block}}@media(max-height:420px){#pwa-install-element .install-dialog.chrome .dialog-body .description{-webkit-line-clamp:3;max-height:70px}}`,
  so = fr`#pwa-install-element .install-dialog.apple{--text-color-normal:#333;--text-color-description:#333;--background-color:rgba(255, 255, 255, 0.8);--text-color-button:#fff;--background-color-button:#fff;--background-color-button-active:rgb(181,181,187);--border-bottom-color:rgba(0, 0, 0, 0.1);--icon-how-to-color:#527AFB;font-family:system-ui,-apple-system,HelveticaNeue,BlinkMacSystemFont,Roboto,"Segoe UI";max-width:380px;width:auto;margin:0 auto;right:0;left:0;font-size:15px;color:var(--text-color-normal);bottom:0;transition:transform .4s cubic-bezier(.33,1,.66,1),opacity .5s cubic-bezier(1,0,1,-2),border .35s ease-in-out;overflow:hidden;pointer-events:none;opacity:0;visibility:visible;transform:translateY(100%);will-change:opacity,transform}#pwa-install-element .install-dialog.apple.dialog-body{display:grid;grid-template-columns:95px 1fr;grid-template-rows:1fr auto;grid-template-areas:"icon description" "welcome welcome" "how-to how-to" "gallery gallery" "button button";border-radius:10px;border-bottom:1px solid transparent;background-color:var(--background-color);filter:drop-shadow(0 5px 15px rgba(0, 0, 0, .5));-webkit-backdrop-filter:blur(5px);backdrop-filter:blur(5px)}#pwa-install-element .install-dialog.apple.dialog-body .icon{display:flex;align-items:center;grid-area:icon;border-bottom:1px solid var(--border-bottom-color)}#pwa-install-element .install-dialog.apple.dialog-body .icon .icon-image{width:64px;height:64px;margin:0 auto;border-radius:6px}#pwa-install-element .install-dialog.apple.dialog-body .close{height:26px;min-width:26px;line-height:0;margin-inline-end:7px;margin-top:7px;margin-inline-start:auto;padding:0;border-radius:50%;opacity:.5;outline:0;color:var(--text-color-normal);border:none;background-color:rgba(0,0,0,0);cursor:pointer;transition:opacity .2s ease-in-out,background-color .2s ease-in-out;grid-area:description}#pwa-install-element .install-dialog.apple.dialog-body .close svg{fill:var(--text-color-normal);width:18px}#pwa-install-element .install-dialog.apple.dialog-body .close:active,#pwa-install-element .install-dialog.apple.dialog-body .close:hover{opacity:1;background-color:var(--background-color-button)}#pwa-install-element .install-dialog.apple.dialog-body .about{display:grid;grid-template-rows:35px 60px;border-bottom:1px solid var(--border-bottom-color);grid-area:description}#pwa-install-element .install-dialog.apple.dialog-body .about .description,#pwa-install-element .install-dialog.apple.dialog-body .about .name{padding-inline-end:15px;overflow:hidden}#pwa-install-element .install-dialog.apple.dialog-body .about .name{font-weight:600;padding-top:10px;padding-inline-end:10px;line-height:22px;align-items:flex-start;display:flex}#pwa-install-element .install-dialog.apple.dialog-body .about .description{font-size:12px;line-height:15px;padding:0;margin-bottom:15px;overflow-y:auto;color:var(--text-color-description)}#pwa-install-element .install-dialog.apple.dialog-body .welcome-to-install{font-size:15px;grid-area:welcome;text-align:start;font-weight:400;padding:15px;width:auto;border-bottom:1px solid var(--border-bottom-color)}#pwa-install-element .install-dialog.apple .action-buttons{grid-area:button;grid-column-start:1;grid-column-end:3;grid-template-columns:unset;gap:unset;padding:15px}#pwa-install-element .install-dialog.apple .action-buttons .button-text{display:flex;flex-direction:row-reverse;align-items:center;gap:15px;justify-content:flex-end}#pwa-install-element .install-dialog.apple .action-buttons .dialog-button{padding:0 20px;text-align:start;font-size:16px}#pwa-install-element .install-dialog.apple .action-buttons .dialog-button.gallery{margin:0}#pwa-install-element .install-dialog.apple .action-buttons{margin:16px;flex-direction:column;border-radius:8px;overflow:hidden;padding:0}#pwa-install-element .install-dialog.apple .action-buttons .dialog-button{border-radius:0;padding:0 20px;text-align:start;font-size:16px}#pwa-install-element .install-dialog.apple .action-buttons .dialog-button.gallery{margin:0}#pwa-install-element .install-dialog.apple .action-buttons #icon-back{width:23px;rotate:90deg}#pwa-install-element .install-dialog.apple .dialog-button{display:grid;height:50px;width:100%;line-height:50px;border-radius:8px;color:var(--text-color-normal)}#pwa-install-element .install-dialog.apple .dialog-button.button{border:none;outline:0;font-family:system-ui,-apple-system,HelveticaNeue,BlinkMacSystemFont;cursor:pointer;-webkit-user-select:none;user-select:none;font-weight:400;font-size:17px;background-color:var(--background-color-button);-webkit-tap-highlight-color:transparent;outline:0}#pwa-install-element .install-dialog.apple .dialog-button.button svg{fill:var(--text-color-normal)}#pwa-install-element .install-dialog.apple .dialog-button.button.install .button-text{opacity:0;display:flex;align-items:center;transition:opacity .4s ease-in-out .1s;overflow:hidden}#pwa-install-element .install-dialog.apple .dialog-button.button.install .button-text>span{text-overflow:ellipsis;white-space:nowrap;overflow:hidden}#pwa-install-element .install-dialog.apple .dialog-button.button.install .button-text>svg{flex-shrink:0;width:22px}#pwa-install-element .install-dialog.apple .dialog-button.button.install .button-text.show{opacity:1;visibility:visible;width:auto;height:auto}#pwa-install-element .install-dialog.apple .dialog-button.button.install .button-text.hide{opacity:0;position:absolute;width:0;height:0;visibility:hidden}#pwa-install-element .install-dialog.apple .dialog-button.button.gallery{display:flex;align-items:center;min-width:50px}#pwa-install-element .install-dialog.apple .dialog-button.button.gallery #pwa-gallery{margin:0 auto;width:23px}#pwa-install-element .install-dialog.apple .dialog-button.button:active{background-color:var(--background-color-button-active)}#pwa-install-element .install-dialog.apple .how-to-body{opacity:0;max-height:0;overflow:hidden;transition:opacity ease-in-out .5s,max-height .5s ease-in-out;grid-area:how-to}#pwa-install-element .install-dialog.apple .how-to-body .how-to-description{display:grid;-webkit-user-select:none;user-select:none;grid-auto-columns:1fr;grid-template-rows:1fr 1fr 1fr;gap:10px;padding:15px;padding-bottom:0}#pwa-install-element .install-dialog.apple .how-to-body .how-to-description .description-step{display:inline-flex;flex-direction:row;gap:15px;align-items:center;font-size:14px}#pwa-install-element .install-dialog.apple .how-to-body .how-to-description .description-step .svg-wrap{position:relative;display:inline-flex;flex-shrink:0;fill:var(--text-color-normal);width:50px;height:50px;align-items:center;border-radius:6px}#pwa-install-element .install-dialog.apple .how-to-body .how-to-description .description-step .svg-wrap #pwa-add,#pwa-install-element .install-dialog.apple .how-to-body .how-to-description .description-step .svg-wrap #pwa-safari,#pwa-install-element .install-dialog.apple .how-to-body .how-to-description .description-step .svg-wrap #pwa-share,#pwa-install-element .install-dialog.apple .how-to-body .how-to-description .description-step .svg-wrap #safari-dots{margin:0 auto}#pwa-install-element .install-dialog.apple .how-to-body .how-to-description .description-step .svg-wrap #pwa-share{margin-bottom:4px;transform:scale(.9)}#pwa-install-element .install-dialog.apple .how-to-body .how-to-description .description-step .svg-wrap #pwa-add{transform:scale(.9)}#pwa-install-element .install-dialog.apple .how-to-body .how-to-description .description-step .svg-wrap #pwa-safari{transform:scale(.92)}#pwa-install-element .install-dialog.apple .how-to-body .how-to-description .description-step .svg-wrap .step-count{position:absolute;line-height:12px;top:3px;left:4px}#pwa-install-element .install-dialog.apple .how-to-body .how-to-description .description-step .step-text{font-weight:600;text-align:start}#pwa-install-element .install-dialog.apple pwa-gallery{grid-column:1/3;max-height:0;opacity:0;transition:opacity ease-in-out .5s,max-height .5s ease-in-out;overflow:hidden}#pwa-install-element .install-dialog.apple pwa-gallery+.action-buttons{display:flex}#pwa-install-element .install-dialog.apple.available{opacity:1;pointer-events:unset;transform:translateY(0);transition:transform .5s cubic-bezier(.33,1,.66,1),border .35s ease-in-out}#pwa-install-element .install-dialog.apple.gallery pwa-gallery{transition:opacity .3s ease-in-out .2s,max-height .5s ease-in-out;max-height:70vh;opacity:1}#pwa-install-element .install-dialog.apple.how-to .dialog-body{border-bottom:1px solid #e0e0e0}#pwa-install-element .install-dialog.apple.how-to .how-to-body{opacity:1;max-height:400px;overflow-y:auto;transition:opacity .3s ease-in-out .2s,max-height .5s ease-in-out}#pwa-install-element .install-dialog.apple.how-to .dialog-button.button.gallery{height:0;opacity:0;min-height:0;padding:0;pointer-events:none}#pwa-install-element .install-dialog.apple.how-to .dialog-button.button.gallery+.install::before{visibility:hidden}#pwa-install-element .install-dialog.apple.gallery .dialog-button.button.install{height:0;opacity:0;min-height:0;padding:0;pointer-events:none}#pwa-install-element .install-dialog.apple.gallery .dialog-button.button.install::before{visibility:hidden}#pwa-install-element .install-dialog.apple.how-to.how-to-manual .action-buttons{margin-top:0;padding-top:0}#pwa-install-element .install-dialog.apple.how-to.how-to-manual .action-buttons .dialog-button{display:none}#pwa-install-element .install-dialog.apple.aqua{--border-bottom-color:rgb(95 95 95 / 30%);--divider-buttons-color:#85858580;--background-color:rgba(255, 255, 255, 0.5);--background-color-button:rgb(211 211 211 / 60%);--text-color-normal:#000;--text-color-description:rgba(75, 75, 75, 0.9);--base-color:255 255 255;--tint-color:rgb(var(--base-color));border:1px solid rgb(var(--base-color)/50%);border-radius:35px;grid-template-columns:100px 1fr;background:color-mix(in srgb,var(--tint-color) 20%,rgb(var(--base-color)/70%) 80%);box-shadow:inset 1px 1px 1px 0 color-mix(in srgb,var(--tint-color) 20%,rgb(var(--base-color)/25%) 80%),inset 0 0 1px 1px color-mix(in srgb,var(--tint-color) 20%,rgb(var(--base-color)/50%) 80%);-webkit-backdrop-filter:blur(3px);backdrop-filter:blur(3px)}#pwa-install-element .install-dialog.apple.aqua .about{margin-right:26px;grid-template-rows:56px 56px}#pwa-install-element .install-dialog.apple.aqua .about .name{align-items:flex-end}#pwa-install-element .install-dialog.apple.aqua .about .description,#pwa-install-element .install-dialog.apple.aqua .about .name{font-size:14px;margin:0;padding:0}#pwa-install-element .install-dialog.apple.aqua .icon{margin-left:26px}#pwa-install-element .install-dialog.apple.aqua .icon .icon-image{border-radius:14px;width:60px;height:60px;margin-left:0}#pwa-install-element .install-dialog.apple.aqua .dialog-button{transition:height .3s ease-in-out;height:48px}#pwa-install-element .install-dialog.apple.aqua .dialog-button.install{border-radius:18px}#pwa-install-element .install-dialog.apple.aqua .dialog-button.install .button-text>svg{width:22px}#pwa-install-element .install-dialog.apple.aqua .dialog-button.gallery{border-radius:50%}#pwa-install-element .install-dialog.apple.aqua .dialog-button.gallery+.install::before{content:"";display:inline-block;width:100%;height:0;border-bottom:1px solid var(--divider-buttons-color)}#pwa-install-element .install-dialog.apple.aqua .welcome-to-install{padding:15px 0;margin:0 26px}#pwa-install-element .install-dialog.apple.aqua .action-buttons{margin:16px;flex-direction:column;border-radius:26px;overflow:hidden;padding:0}#pwa-install-element .install-dialog.apple.aqua .action-buttons .button-text{display:flex;flex-direction:row-reverse;align-items:center;gap:15px;justify-content:flex-end}#pwa-install-element .install-dialog.apple.aqua .action-buttons .dialog-button{border-radius:0;padding:0 20px;text-align:start;font-size:16px}#pwa-install-element .install-dialog.apple.aqua .action-buttons .dialog-button.gallery{margin:0}#pwa-install-element .install-dialog.apple.aqua .action-buttons #icon-back{width:23px;rotate:90deg}#pwa-install-element .install-dialog.apple.aqua .action-buttons svg{fill:var(--text-color-normal)}#pwa-install-element .install-dialog.apple.aqua .close{height:42px;min-width:42px;margin-inline-end:14px;margin-top:14px;background-color:rgb(var(--base-color)/80%);border:1px solid rgb(var(--base-color)/90%)}#pwa-install-element .install-dialog.apple.aqua .close svg{width:28px}#pwa-install-element .install-dialog.apple.aqua.apple-mobile.how-to .dialog-button.button.gallery{height:0;opacity:0;min-height:0;padding:0}#pwa-install-element .install-dialog.apple.aqua.apple-mobile.how-to .dialog-button.button.gallery+.install::before{visibility:hidden}#pwa-install-element .install-dialog.apple.aqua.apple-mobile.how-to .install{border-top-left-radius:26px;border-top-right-radius:26px}#pwa-install-element .install-dialog.apple.aqua.apple-mobile.gallery .dialog-button.button.install{height:0;opacity:0;min-height:0;padding:0}#pwa-install-element .install-dialog.apple.aqua.apple-mobile.gallery .dialog-button.button.install::before{visibility:hidden}#pwa-install-element .install-dialog.apple.aqua.apple-mobile.gallery .dialog-button.button.gallery{border-bottom-left-radius:26px;border-bottom-right-radius:26px}#pwa-install-element .install-dialog.apple.aqua.apple-mobile .how-to-body .how-to-description .description-step .svg-wrap{border-radius:50%;width:60px;height:60px;background-color:color-mix(in srgb,var(--tint-color) 20%,color-mix(in srgb,var(--text-color-normal) 10%,transparent) 50%)}#pwa-install-element .install-dialog.apple.desktop{--text-color-normal:rgba(0, 0, 0, 0.85);--text-color-description:rgba(0, 0, 0, 0.85);--icon-how-to-color:rgba(0, 0, 0, 0.50);--background-color:rgb(246 246 246 / 85%);--background-color-button:#c6c1c6;--background-color-button-active:linear-gradient(0deg, rgba(64,121,250,1) 0%, rgba(84,144,251,1) 100%);--border-bottom-color:rgb(185 185 185);grid-template-columns:65px 1fr;padding:10px;max-width:282px;border:1px solid var(--border-bottom-color)}#pwa-install-element .install-dialog.apple.desktop .icon{margin-left:0;align-items:flex-start;padding-bottom:12px}#pwa-install-element .install-dialog.apple.desktop .icon .icon-image{border-radius:10px;width:52px;height:52px;margin-left:0;filter:drop-shadow(0 1px 1px rgba(0, 0, 0, .15))}#pwa-install-element .install-dialog.apple.desktop .close{background:var(--background-color-button);height:20px;min-width:20px;margin-inline-end:-5px;margin-top:-5px}#pwa-install-element .install-dialog.apple.desktop .close svg{width:14px}#pwa-install-element .install-dialog.apple.desktop .about{display:flex;flex-direction:column;justify-content:center;gap:5px;padding-bottom:8px;padding-right:15px;margin-right:0}#pwa-install-element .install-dialog.apple.desktop .about .name{font-size:13px;line-height:16px;font-weight:700;padding:0;margin:0}#pwa-install-element .install-dialog.apple.desktop .about .description{margin:0;min-width:100%}#pwa-install-element .install-dialog.apple.desktop .about .description,#pwa-install-element .install-dialog.apple.desktop .welcome-to-install{font-size:11px;line-height:14px}#pwa-install-element .install-dialog.apple.desktop .description{border-bottom:none}#pwa-install-element .install-dialog.apple.desktop .welcome-to-install{padding:12px 0;margin:0}#pwa-install-element .install-dialog.apple.desktop .action-buttons{padding:0;margin:0;padding-top:8px}#pwa-install-element .install-dialog.apple.desktop .action-buttons .dialog-button{font-size:13px;font-weight:400;padding:6px 10px;border-radius:6px;height:unset;min-height:30px;line-height:18px;background-color:rgba(0,0,0,0)}#pwa-install-element .install-dialog.apple.desktop .action-buttons .dialog-button.install svg{transform:none;width:18px}#pwa-install-element .install-dialog.apple.desktop .action-buttons .dialog-button.gallery #pwa-gallery{width:18px;height:14px}#pwa-install-element .install-dialog.apple.desktop .action-buttons .dialog-button .button-text{gap:10px}#pwa-install-element .install-dialog.apple.desktop .action-buttons .dialog-button #icon-back{width:14px}#pwa-install-element .install-dialog.apple.desktop .close:active,#pwa-install-element .install-dialog.apple.desktop .dialog-button.button:active{background:var(--background-color-button);filter:brightness(105%)}#pwa-install-element .install-dialog.apple.desktop .close:active .button-text,#pwa-install-element .install-dialog.apple.desktop .dialog-button.button:active .button-text{filter:brightness(90%)}#pwa-install-element .install-dialog.apple.desktop .how-to-body .how-to-description{padding:0 3px;padding-top:12px;grid-template-rows:1fr 1fr}#pwa-install-element .install-dialog.apple.desktop .how-to-body .how-to-description .description-step{font-size:12px;gap:16px}#pwa-install-element .install-dialog.apple.desktop .how-to-body .how-to-description .description-step .svg-wrap{width:32px;height:32px;color:var(--icon-how-to-color)}#pwa-install-element .install-dialog.apple.desktop .how-to-body .how-to-description .description-step .svg-wrap #pwa-share{width:16px;margin-bottom:2px;transform:none}#pwa-install-element .install-dialog.apple.desktop .how-to-body .how-to-description .description-step .svg-wrap #pwa-add{width:18px;transform:none}#pwa-install-element .install-dialog.apple.desktop.gallery #pwa-gallery{transform:rotate(180deg)}#pwa-install-element .install-dialog.apple.desktop.aqua{--border-bottom-color:rgb(95 95 95 / 50%);--background-color:rgb(246 246 246 / 50%);padding:16px}#pwa-install-element .install-dialog.apple.desktop.aqua .icon .icon-image{border-radius:14px}#pwa-install-element .install-dialog.apple.desktop.aqua .about{padding-bottom:12px}#pwa-install-element .install-dialog.apple.desktop.aqua .action-buttons{border-radius:unset}#pwa-install-element .install-dialog.apple.desktop.aqua .action-buttons .install::before{content:none}#pwa-install-element .install-dialog.apple.desktop.aqua .action-buttons:last-child{border-bottom-left-radius:14px;border-bottom-right-radius:14px}#pwa-install-element .install-dialog.apple.desktop.aqua .close{margin-inline-end:0;margin-top:0;background:unset;background-color:rgb(var(--base-color)/80%)}#pwa-install-element .install-dialog.apple.desktop.aqua .how-to-body .how-to-description .description-step .svg-wrap{color:unset}@media(min-width:667px){#pwa-install-element .install-dialog.apple{top:0;bottom:unset;transform:translateY(calc(-100% - 40px));right:28px;left:auto}#pwa-install-element .install-dialog.apple.available{top:28px;bottom:auto;max-height:calc(95vh - 28px)}}@media(min-width:667px)and (max-width:1366px){#pwa-install-element .install-dialog.apple{right:max(28px,env(safe-area-inset-right,28px));left:auto}}@media(max-width:666px){#pwa-install-element .install-dialog.apple .description-step .step-text{font-size:13px}#pwa-install-element .install-dialog.apple.available{bottom:20px;max-height:calc(88vh - 20px)}#pwa-install-element .install-dialog.apple.dialog-body{filter:drop-shadow(rgba(0, 0, 0, .5) 0 0 15px)}}@media(max-width:428px){#pwa-install-element .install-dialog.apple.dialog-body:not(.aqua){max-width:100vw;filter:drop-shadow(rgba(0, 0, 0, .5) 0 -5px 10px);border-bottom-left-radius:0;border-bottom-right-radius:0}#pwa-install-element .install-dialog.apple.dialog-body:not(.aqua) .action-buttons{margin-bottom:max(16px,env(safe-area-inset-bottom))}#pwa-install-element .install-dialog.apple.dialog-body:not(.aqua).available{bottom:0;max-height:85vh}#pwa-install-element .install-dialog.apple.dialog-body.aqua{bottom:calc(20px + env(safe-area-inset-bottom));margin:0 max(env(safe-area-inset-left),20px)}}@media(max-height:548px){#pwa-install-element .install-dialog.apple.dialog-body.available{overflow-y:auto;max-height:calc(90vh - 28px - env(safe-area-inset-bottom,0px))}}@media(max-height:600px){#pwa-install-element .install-dialog.apple pwa-gallery{overflow-y:auto}}@media(prefers-color-scheme:dark){#pwa-install-element .install-dialog.apple.dialog-body{--text-color-normal:#fff;--text-color-description:#9E9AA1;--background-color:rgb(25 25 25 / 90%);--background-color-button:#353535;--background-color-button-active:#454545;--border-bottom-color:#353535}#pwa-install-element .install-dialog.apple.dialog-body .close:active,#pwa-install-element .install-dialog.apple.dialog-body .dialog-button.button:active{filter:brightness(105%)}#pwa-install-element .install-dialog.apple.dialog-body .close:active .button-text,#pwa-install-element .install-dialog.apple.dialog-body .dialog-button.button:active .button-text{filter:brightness(90%)}#pwa-install-element .install-dialog.apple.dialog-body.desktop{--text-color-description:var(--text-color-normal);--icon-how-to-color:#bcb8b6;--background-color:rgb(45 45 45 / 90%);--border-bottom-color:#5b5b5b;--background-color-button:#6d6765;--background-color-button-active:linear-gradient(0deg, rgba(59,108,200,1) 0%, rgba(66,123,250,1) 100%);outline:1px solid #1c1c1c;color-scheme:dark}#pwa-install-element .install-dialog.apple.dialog-body.desktop.aqua{outline:0;--border-bottom-color:rgb(142 142 142 / 65%)}#pwa-install-element .install-dialog.apple.dialog-body.aqua{--text-color-normal:#fff;--text-color-description:rgb(189 177 175 / 80%);--background-color-button:rgb(54 56 54 / 60%);--divider-buttons-color:#4e4e51;--border-bottom-color:rgb(84 84 88 / 65%);--base-color:50 50 50;border-color:rgb(var(--base-color)/30%)}#pwa-install-element .install-dialog.apple.dialog-body.aqua .close{background-color:rgba(30,30,30,.8);border:1px solid rgba(60,60,60,.9)}}`,
  co = (e, t, n, r, i, a, o, s, c, l, u, d, f, p, m, h, g = !1) => {
    let _ = () => ({ available: c, gallery: f }),
      ee = !i && s.screenshots && s.screenshots.length
    return z`
        <div id="pwa-install-element" dir="${g ? `rtl` : `ltr`}">
            <div class="install-dialog chrome ${gi(_())}">
                <div class="dialog-body">
                    <div class="icon">
                        <img src="${o}" alt="icon" class="icon-image" draggable="false">
                    </div>
                    <div class="about">
                        <div class="name">
                            <label>${e}</label>
                            ${
                              a
                                ? ``
                                : z`<button class="material-button secondary close" @click='${l}'>
                                <svg viewBox="0 0 24 24"><path d="M5.3 18.7c.2.2.4.3.7.3s.5-.1.7-.3l5.3-5.3 5.3 5.3a1.08 1.08 0 0 0 .7.3 1.08 1.08 0 0 0 .7-.3c.4-.4.4-1 0-1.4L13.4 12l5.3-5.3c.4-.4.4-1 0-1.4s-1-.4-1.4 0L12 10.6 6.7 5.3c-.4-.4-1-.4-1.4 0s-.4 1 0 1.4l5.3 5.3-5.3 5.3c-.4.4-.4 1 0 1.4z"/></svg>
                            </button>`
                            }
                        </div>
                        <div class="hostname">${location.hostname}</div>
                        
                    </div>
                    ${t ? z`<div class="description app-description">${t}</div>` : ``}
                    ${r ? `` : z`<hr><div class="description install-description">${n || `${K(`This site has app functionality.`)} ${K(`Install it on your device for extensive experience and easy access.`)}`}</div>`}
                    ${ee && c ? z`<pwa-gallery .screenshots=${s.screenshots} .rtl="${g}"></pwa-gallery>` : ``}
                    <div class="action-buttons">
                        ${ee ? z`<button class="material-button secondary" @click='${d}'>${K(f ? `Less` : `More`)}</button>` : ``}
                        <button class="material-button primary install" @click='${u}'>${K(`Install`)}</button>
                    </div>
                </div>
            </div>
            <div class="install-dialog chrome mobile ${gi(_())}">
                <pwa-bottom-sheet .props=${{ name: e, icon: o, description: t }} .disableClose=${a} .install=${u} .hideDialog=${l} .toggleHowTo=${p} .howToRequested=${m} .fallback=${h}>
                    ${ee && c ? z`<pwa-gallery .screenshots=${s.screenshots} .rtl="${g}"></pwa-gallery>` : ``}
                </pwa-bottom-sheet>
            </div>
        </div>`
  },
  lo = (e, t, n, r, i, a, o = !1, s, c, l, u, d, f, p, m, h = !1, g = !1, _ = !1, ee = {}) => {
    let te = !i && c.screenshots && c.screenshots.length,
      ne = { '--tint-color': Y.getPageBackgroundColor(), ...ee }
    return z`
        <aside id="pwa-install-element" dir="${h ? `rtl` : `ltr`}">
            <article class="install-dialog apple ${gi({ available: l, aqua: g, 'how-to': f, 'how-to-manual': o, gallery: m, desktop: _, 'apple-mobile': !_ })} dialog-body" style="${yi(ne)}">
                <div class="icon">
                    <img src="${s}" alt="icon" class="icon-image" draggable="false">
                </div>
                <div class="about">
                    <div class="name">
                        ${e}
                    </div>
                    <div class="description">${t || location.hostname}</div>
                </div>
                ${
                  a
                    ? ``
                    : z`<button type="button" title="close" class="close" @click='${u}' ontouchstart="">
                    <svg viewBox="0 0 24 24"><path d="M5.3 18.7c.2.2.4.3.7.3s.5-.1.7-.3l5.3-5.3 5.3 5.3a1.08 1.08 0 0 0 .7.3 1.08 1.08 0 0 0 .7-.3c.4-.4.4-1 0-1.4L13.4 12l5.3-5.3c.4-.4.4-1 0-1.4s-1-.4-1.4 0L12 10.6 6.7 5.3c-.4-.4-1-.4-1.4 0s-.4 1 0 1.4l5.3 5.3-5.3 5.3c-.4.4-.4 1 0 1.4z"/></svg>
                </button>`
                }
                ${
                  r
                    ? ``
                    : z`<div class="welcome-to-install">
                    ${n || `${K(`This site has app functionality.`)} ${K(_ ? `Add it to your Dock for extensive experience and easy access.` : `Add it to your Home Screen for extensive experience and easy access.`)}`}</div>`
                }
                <div class="how-to-body">
                    <div class="how-to-description">
                        ${
                          _
                            ? ``
                            : z`
                        <div class="description-step">
                            <div class="svg-wrap">
                                <svg id="pwa-safari" viewBox="0 0 20.283 19.932" width="24" height="24">
                                    <g fill="currentColor"><path d="M9.96 19.922c5.45 0 9.962-4.522 9.962-9.961C19.922 4.51 15.4 0 9.952 0 4.511 0 0 4.512 0 9.96c0 5.44 4.521 9.962 9.96 9.962Zm0-1.66A8.26 8.26 0 0 1 1.67 9.96c0-4.61 3.672-8.3 8.281-8.3 4.61 0 8.31 3.69 8.31 8.3 0 4.61-3.69 8.3-8.3 8.3Z"/><path d="m5.87 14.883 5.605-2.735a1.47 1.47 0 0 0 .683-.673l2.725-5.596c.312-.664-.166-1.182-.85-.84L8.447 7.764c-.302.136-.508.341-.674.673L5.03 14.043c-.312.645.196 1.152.84.84Zm4.09-3.72A1.19 1.19 0 0 1 8.77 9.97c0-.664.527-1.201 1.19-1.201a1.2 1.2 0 0 1 1.202 1.2c0 .655-.537 1.192-1.201 1.192Z"/></g>
                                </svg>
                            </div>
                            <div class="step-text">${K(`Open in your main browser`)}</div>
                        </div>`
                        }
                        ${
                          _ || Y.isAppleMobileNonSafari() || Y.isIPad()
                            ? ``
                            : z`
                        <div class="description-step">
                            <div class="svg-wrap">
                                <svg id="safari-dots" width="22" height="24" viewBox="0 0 24 24">
                                    <circle cx="2" cy="12" r="2" fill="currentColor"/>
                                    <circle cx="12" cy="12" r="2" fill="currentColor"/>
                                    <circle cx="22" cy="12" r="2" fill="currentColor"/>
                                </svg>
                            </div>
                            <div class="step-text">${K(`Press More if no Share icon`)}</div>
                        </div>`
                        }
                        <div class="description-step">
                            <div class="svg-wrap">
                                <svg id="pwa-share" width="25" height="32" viewBox="0 0 17.695 26.475">
                                    <g fill="currentColor"><path d="M17.334 10.762v9.746c0 2.012-1.025 3.027-3.066 3.027H3.066C1.026 23.535 0 22.52 0 20.508v-9.746C0 8.75 1.025 7.734 3.066 7.734h2.94v1.573h-2.92c-.977 0-1.514.527-1.514 1.543v9.57c0 1.015.537 1.543 1.514 1.543h11.152c.967 0 1.524-.527 1.524-1.543v-9.57c0-1.016-.557-1.543-1.524-1.543h-2.91V7.734h2.94c2.04 0 3.066 1.016 3.066 3.028Z"/><path d="M8.662 15.889c.42 0 .781-.352.781-.762V5.097l-.058-1.464.654.693 1.484 1.582a.698.698 0 0 0 .528.235c.4 0 .713-.293.713-.694 0-.205-.088-.361-.235-.508l-3.3-3.183c-.196-.196-.362-.264-.567-.264-.195 0-.361.069-.566.264L4.795 4.94a.681.681 0 0 0-.225.508c0 .4.293.694.703.694.186 0 .4-.079.538-.235l1.474-1.582.664-.693-.058 1.465v10.029c0 .41.351.762.771.762Z"/></g>
                                </svg>
                            </div>
                            <div class="step-text">${K(`Press Share in Navigation bar`)}</div>
                        </div>
                        ${
                          !_ && Y.isIPad()
                            ? z`
                        <div class="description-step">
                            <div class="svg-wrap">
                                <svg id="safari-dots" width="22" height="24" viewBox="0 0 24 24">
                                    <circle cx="2" cy="12" r="2" fill="currentColor"/>
                                    <circle cx="12" cy="12" r="2" fill="currentColor"/>
                                    <circle cx="22" cy="12" r="2" fill="currentColor"/>
                                </svg>
                            </div>
                            <div class="step-text">${K(`Press More in Share menu`)}</div>
                        </div>`
                            : ``
                        }
                        <div class="description-step">
                            <div class="svg-wrap">
                                ${
                                  _
                                    ? z`<svg id="pwa-add" viewBox="0 0 23.389 17.979" width="25" height="25">
                                        <g fill="currentColor"><path d="M1.045 3.291v1.377h20.937V3.291Zm2.021 14.688h16.895c2.05 0 3.066-1.006 3.066-3.018V3.027C23.027 1.016 22.012 0 19.961 0H3.066C1.026 0 0 1.016 0 3.027v11.934c0 2.012 1.025 3.018 3.066 3.018Zm.02-1.573c-.977 0-1.514-.517-1.514-1.533V3.115c0-1.015.537-1.543 1.514-1.543H19.94c.967 0 1.514.528 1.514 1.543v11.758c0 1.016-.547 1.533-1.514 1.533Z"/><path d="M4.2 14.014c0 .508.35.85.868.85h12.92c.518 0 .87-.343.87-.85v-1.465c0-.508-.352-.85-.87-.85H5.068c-.517 0-.869.342-.869.85Z"/></g>
                                    </svg>`
                                    : z`<svg id="pwa-add" width="25" height="25">
                                        <g><path d="m23.40492,1.60784c-1.32504,-1.32504 -3.19052,-1.56912 -5.59644,-1.56912l-10.65243,0c-2.33622,0 -4.2017,0.24408 -5.5267,1.56912c-1.32504,1.34243 -1.56911,3.17306 -1.56911,5.50924l0,10.5827c0,2.40596 0.22665,4.254 1.55165,5.57902c1.34246,1.32501 3.19052,1.5691 5.59647,1.5691l10.60013,0c2.40592,0 4.2714,-0.24408 5.59644,-1.5691c1.325,-1.34245 1.55166,-3.17306 1.55166,-5.57902l0,-10.51293c0,-2.40596 -0.22666,-4.25401 -1.55166,-5.57901zm-0.38355,5.21289l0,11.24518c0,1.51681 -0.20924,2.94643 -1.02865,3.78327c-0.83683,0.83685 -2.30134,1.0635 -3.81815,1.0635l-11.33234,0c-1.51681,0 -2.96386,-0.22665 -3.80073,-1.0635c-0.83683,-0.83684 -1.04607,-2.26646 -1.04607,-3.78327l0,-11.19288c0,-1.5517 0.20924,-3.01617 1.02865,-3.85304c0.83687,-0.83683 2.31876,-1.04607 3.87042,-1.04607l11.28007,0c1.51681,0 2.98132,0.22666 3.81815,1.06353c0.81941,0.81941 1.02865,2.26645 1.02865,3.78327zm-10.53039,12.08205c0.64506,0 1.02861,-0.43586 1.02861,-1.13326l0,-4.34117l4.53294,0c0.66252,0 1.13326,-0.36613 1.13326,-0.99376c0,-0.64506 -0.43586,-1.02861 -1.13326,-1.02861l-4.53294,0l0,-4.53294c0,-0.6974 -0.38355,-1.13326 -1.02861,-1.13326c-0.62763,0 -0.99376,0.45332 -0.99376,1.13326l0,4.53294l-4.51552,0c-0.69737,0 -1.15069,0.38355 -1.15069,1.02861c0,0.62763 0.48817,0.99376 1.15069,0.99376l4.51552,0l0,4.34117c0,0.66252 0.36613,1.13326 0.99376,1.13326z" /></g>
                                    </svg>`
                                }
                            </div>
                            <div class="step-text">${K(_ ? `Press Add to Dock` : `Scroll down to "Add to Home Screen"`)}</div>
                        </div>
                    </div>
                </div>
                ${te && l ? z`<pwa-gallery .screenshots=${c.screenshots} .theme="${_ ? `apple_desktop` : `apple_mobile`}" .rtl="${h}"></pwa-gallery>` : ``}
                <div class="action-buttons">
                    ${
                      te
                        ? z`<button class="dialog-button button gallery" @click=${p} ontouchstart="">
                    <span class="button-text">
                            ${
                              m
                                ? z`<span>${K(`Back`)}</span>
                    <svg id="icon-back" viewBox="0 0 10 6"><path d="m1.102 2.21 3.169 3.24c.22.222.462.333.729.333a.94.94 0 0 0 .378-.083 1.19 1.19 0 0 0 .347-.25L8.89 2.21a.8.8 0 0 0 .246-.593.838.838 0 0 0-.118-.44.884.884 0 0 0-.312-.311.84.84 0 0 0-1.063.167L4.854 3.92h.299L2.359 1.033a.868.868 0 0 0-.642-.286.822.822 0 0 0-.43.119.935.935 0 0 0-.312.312.863.863 0 0 0-.115.44c0 .116.02.223.057.32a.898.898 0 0 0 .185.272Z"/>`
                                : z`
                            <span>${K(`Show Gallery`)}</span>
                            <svg id="pwa-gallery" width="26" height="26" viewBox="0 0 23.538 18.022"><path d="M2.79 18.022h17.958c1.834 0 2.79-.969 2.79-2.778V2.791C23.538.969 22.582 0 20.748 0H2.791C.956 0 0 .956 0 2.79v12.454c0 1.835.956 2.778 2.79 2.778zM.879 2.83C.878 1.55 1.55.88 2.816.88h17.906c1.228 0 1.938.671 1.938 1.95v12.067L16.756 9.47c-.517-.414-.995-.685-1.615-.685-.607 0-1.085.22-1.576.672L8.927 13.59l-1.938-1.796c-.426-.387-.853-.607-1.382-.607-.504 0-.879.207-1.305.594L.878 14.986zm6.46 6.356a2.39 2.39 0 002.377-2.39c0-1.304-1.072-2.39-2.377-2.39a2.401 2.401 0 00-2.39 2.39 2.393 2.393 0 002.39 2.39z"/>
                            </svg>`
                            }
                        </span>
                        
                    </button>`
                        : ``
                    }
                    <button class="dialog-button button install" @click=${d} ontouchstart="">
                        <span class="button-text ${f ? `show` : `hide`}">
                            <span>${K(`Back`)}</span>
                            <svg id="icon-back" viewBox="0 0 10 6"><path d="m1.102 2.21 3.169 3.24c.22.222.462.333.729.333a.94.94 0 0 0 .378-.083 1.19 1.19 0 0 0 .347-.25L8.89 2.21a.8.8 0 0 0 .246-.593.838.838 0 0 0-.118-.44.884.884 0 0 0-.312-.311.84.84 0 0 0-1.063.167L4.854 3.92h.299L2.359 1.033a.868.868 0 0 0-.642-.286.822.822 0 0 0-.43.119.935.935 0 0 0-.312.312.863.863 0 0 0-.115.44c0 .116.02.223.057.32a.898.898 0 0 0 .185.272Z"/>
                        </span>
                        <span class="button-text ${f ? `hide` : `show`}">
                            <span>${K(_ ? `Add to Dock` : `Add to Home Screen`)}</span>
                            <svg viewBox="0 0 25 25">
                                <use href="#pwa-add"></use>
                            </svg>
                        </span>
                    </button>
                </div>
            </article>
        </aside>`
  },
  Z = function (e, t, n, r) {
    var i,
      a = arguments.length,
      o = a < 3 ? t : r === null ? (r = Object.getOwnPropertyDescriptor(t, n)) : r
    if (typeof Reflect == `object` && typeof Reflect.decorate == `function`)
      o = Reflect.decorate(e, t, n, r)
    else
      for (var s = e.length - 1; s >= 0; s--)
        (i = e[s]) && (o = (a < 3 ? i(o) : a > 3 ? i(t, n, o) : i(t, n)) || o)
    return (a > 3 && o && Object.defineProperty(t, n, o), o)
  },
  Q = function (e, t) {
    if (typeof Reflect == `object` && typeof Reflect.metadata == `function`)
      return Reflect.metadata(e, t)
  },
  $ = class extends U {
    constructor() {
      ;(super(...arguments),
        (this.manifestUrl = `/manifest.json`),
        (this.icon = ``),
        (this.name = ``),
        (this.description = ``),
        (this.installDescription = ``),
        (this.disableDescription = !1),
        (this.disableScreenshots = !1),
        (this.disableScreenshotsApple = !1),
        (this.disableScreenshotsChrome = !1),
        (this.manualApple = !1),
        (this.manualChrome = !1),
        (this.manualHowTo = !1),
        (this.disableChrome = !1),
        (this.disableClose = !1),
        (this.disableFallback = !1),
        (this.useLocalStorage = !1),
        (this.styles = {}),
        (this.externalPromptEvent = null),
        (this.platforms = []),
        (this.userChoiceResult = ``),
        (this.isDialogHidden = Y.getStorageFlag(`pwa-hide-install`)),
        (this.isInstallAvailable = !1),
        (this.isAppleMobilePlatform = !1),
        (this.isAppleDesktopPlatform = !1),
        (this.isApple26Plus = !1),
        (this.isAndroidFallback = !1),
        (this.isAndroid = !1),
        (this.isUnderStandaloneMode = !1),
        (this.isRelatedAppsInstalled = !1),
        (this._isRTL = !1),
        (this._manifest = new Ja()),
        (this._howToRequested = !1),
        (this._galleryRequested = !1),
        (this._install = {
          handleEvent: () => {
            window.defferedPromptEvent &&
              (this.hideDialog(),
              window.defferedPromptEvent.prompt(),
              window.defferedPromptEvent.userChoice
                .then((e) => {
                  ;((this.userChoiceResult = e.outcome),
                    Y.eventUserChoiceResult(this, this.userChoiceResult))
                })
                .catch((e) => {
                  Y.eventInstalledFail(this)
                }),
              (window.defferedPromptEvent = null))
          },
          passive: !0
        }),
        (this.install = () => {
          this.isAppleMobilePlatform || this.isAppleDesktopPlatform
            ? ((this._howToRequested = !0), this.requestUpdate())
            : this._install.handleEvent()
        }),
        (this._hideDialog = {
          handleEvent: () => {
            ;((this.isDialogHidden = !0),
              Y.setStorageFlag(`pwa-hide-install`, !0, this.useLocalStorage),
              this.requestUpdate())
          },
          passive: !0
        }),
        (this._hideDialogUser = () => {
          ;(Y.eventUserChoiceResult(this, `dismissed`),
            (this.userChoiceResult = `dismissed`),
            this.hideDialog())
        }),
        (this.hideDialog = () => {
          this._hideDialog.handleEvent()
        }),
        (this.showDialog = (e = !1) => {
          ;((this.isDialogHidden = !1),
            e && (this.isInstallAvailable = !0),
            Y.setStorageFlag(`pwa-hide-install`, !1, this.useLocalStorage),
            this.requestUpdate())
        }),
        (this.getInstalledRelatedApps = async () => await Y.getInstalledRelatedApps()),
        (this._toggleHowTo = {
          handleEvent: () => {
            ;((this._howToRequested = !this._howToRequested),
              this._howToRequested && this._galleryRequested && (this._galleryRequested = !1),
              this.requestUpdate(),
              this._howToRequested && Y.eventInstallHowTo(this))
          },
          passive: !0
        }),
        (this._toggleGallery = {
          handleEvent: () => {
            ;((this._galleryRequested = !this._galleryRequested),
              this._howToRequested && this._galleryRequested && (this._howToRequested = !1),
              this._galleryRequested && Y.eventGallery(this),
              this.requestUpdate())
          },
          passive: !0
        }),
        (this._init = async () => {
          ;((window.defferedPromptEvent = null),
            await this._checkPlatform(),
            await this._checkInstallAvailable(),
            `onappinstalled` in window &&
              window.addEventListener(`appinstalled`, (e) => {
                ;((window.defferedPromptEvent = null),
                  (this.isInstallAvailable = !1),
                  this.requestUpdate(),
                  Y.eventInstalledSuccess(this))
              }),
            Object.assign(
              this,
              await Y.fetchAndProcessManifest(
                this.manifestUrl,
                this.icon,
                this.name,
                this.description
              )
            ))
        }),
        (this._requestUpdate = () => {
          this.requestUpdate()
        }))
    }
    static get styles() {
      return [oo, to, so]
    }
    async _checkPlatform() {
      ;((this.isUnderStandaloneMode = Y.isStandalone()),
        (this.isRelatedAppsInstalled = await Y.isRelatedAppsInstalled()),
        (this.isAppleMobilePlatform = Y.isAppleMobile()),
        (this.isAppleDesktopPlatform = Y.isAppleDesktop()),
        (this.isApple26Plus =
          Y.isApple26Plus() && (this.isAppleMobilePlatform || this.isAppleDesktopPlatform)),
        (this.isAndroidFallback = Y.isAndroidFallback()),
        (this.isAndroid = Y.isAndroid()))
    }
    async _triggerAppleDialog() {
      setTimeout(() => {
        ;((this.isInstallAvailable = !0), this.requestUpdate(), Y.eventInstallAvailable(this))
      }, 500)
    }
    async _checkInstallAvailable() {
      if (this.isUnderStandaloneMode) return
      if (this.isAppleMobilePlatform || this.isAppleDesktopPlatform)
        return (
          this.manualApple && this.hideDialog(),
          void (document.readyState === `complete`
            ? await this._triggerAppleDialog()
            : window.addEventListener(`load`, async () => {
                await this._triggerAppleDialog()
              }))
        )
      let e = !1
      if (!this.disableChrome && window.BeforeInstallPromptEvent) {
        this.manualChrome && this.hideDialog()
        let t = (t) => {
          ;((window.defferedPromptEvent = t),
            t.preventDefault(),
            (this.platforms = t.platforms),
            this.isRelatedAppsInstalled
              ? (this.isInstallAvailable = !1)
              : ((this.isInstallAvailable = !0), Y.eventInstallAvailable(this)),
            this.userChoiceResult === `accepted` &&
              ((this.isDialogHidden = !0), Y.eventInstalledSuccess(this)),
            (e = !0),
            (this.isAndroidFallback = !1),
            this.requestUpdate())
        }
        this.externalPromptEvent == null
          ? window.addEventListener(`beforeinstallprompt`, t)
          : setTimeout(() => t(this.externalPromptEvent), 300)
      }
      if (!this.disableFallback && this.isAndroid && !e) {
        if (this.isAndroidFallback)
          return void setTimeout(() => {
            ;((this.isInstallAvailable = !0), this.requestUpdate(), Y.eventInstallAvailable(this))
          }, 1e3)
        if (`userActivation` in navigator && !this.isRelatedAppsInstalled) {
          let t = navigator.userActivation,
            n = setInterval(() => {
              ;(t.isActive || t.hasBeenActive) &&
                (e ||
                  ((this.isAndroidFallback = !0),
                  (this.isInstallAvailable = !0),
                  this.requestUpdate(),
                  Y.eventInstallAvailable(this)),
                clearInterval(n))
            }, 1e3)
          setTimeout(() => clearInterval(n), 3e4)
        }
      }
    }
    async connectedCallback() {
      ;(await (async (e) => {
        switch ((e.slice(0, 2) === `nb` && (e = `no`), e)) {
          case `zh`:
          case `zh-TW`:
            e = `zh-CN`
        }
        try {
          Wa.get(e) ? await Ka(e) : await Ka(e.slice(0, 2))
        } catch {}
      })(navigator.language),
        (this._isRTL = (() => {
          let e = Ga()
          return [`ar`, `he`, `fa`, `ur`].includes(e)
        })()),
        await this._init(),
        super.connectedCallback())
    }
    willUpdate(e) {
      this.externalPromptEvent &&
        e.has(`externalPromptEvent`) &&
        typeof this.externalPromptEvent == `object` &&
        this._init()
    }
    render() {
      return this.isAppleMobilePlatform || this.isAppleDesktopPlatform
        ? z`${lo(this.name, this.description, this.installDescription, this.disableDescription, this.disableScreenshots || this.disableScreenshotsApple, this.disableClose, this.manualHowTo, this.icon, this._manifest, this.isInstallAvailable && !this.isDialogHidden, this._hideDialogUser, this._toggleHowTo, this._howToRequested || this.manualHowTo, this._toggleGallery, this._galleryRequested, this._isRTL, this.isApple26Plus, this.isAppleDesktopPlatform, this.styles)}`
        : z`${co(this.name, this.description, this.installDescription, this.disableDescription, this.disableScreenshots || this.disableScreenshotsChrome, this.disableClose, this.icon, this._manifest, this.isInstallAvailable && !this.isDialogHidden, this._hideDialogUser, this._install, this._toggleGallery, this._galleryRequested, this._toggleHowTo, this._howToRequested, this.isAndroidFallback, this._isRTL)}`
    }
  }
;(Z(
  [W({ attribute: `manifest-url` }), Q(`design:type`, Object)],
  $.prototype,
  `manifestUrl`,
  void 0
),
  Z([W(), Q(`design:type`, Object)], $.prototype, `icon`, void 0),
  Z([W(), Q(`design:type`, Object)], $.prototype, `name`, void 0),
  Z([W(), Q(`design:type`, Object)], $.prototype, `description`, void 0),
  Z(
    [W({ attribute: `install-description` }), Q(`design:type`, Object)],
    $.prototype,
    `installDescription`,
    void 0
  ),
  Z(
    [W({ attribute: `disable-install-description`, type: Boolean }), Q(`design:type`, Object)],
    $.prototype,
    `disableDescription`,
    void 0
  ),
  Z(
    [W({ attribute: `disable-screenshots`, type: Boolean }), Q(`design:type`, Object)],
    $.prototype,
    `disableScreenshots`,
    void 0
  ),
  Z(
    [W({ attribute: `disable-screenshots-apple`, type: Boolean }), Q(`design:type`, Object)],
    $.prototype,
    `disableScreenshotsApple`,
    void 0
  ),
  Z(
    [W({ attribute: `disable-screenshots-chrome`, type: Boolean }), Q(`design:type`, Object)],
    $.prototype,
    `disableScreenshotsChrome`,
    void 0
  ),
  Z(
    [W({ attribute: `manual-apple`, type: Boolean }), Q(`design:type`, Object)],
    $.prototype,
    `manualApple`,
    void 0
  ),
  Z(
    [W({ attribute: `manual-chrome`, type: Boolean }), Q(`design:type`, Object)],
    $.prototype,
    `manualChrome`,
    void 0
  ),
  Z(
    [W({ attribute: `manual-how-to`, type: Boolean }), Q(`design:type`, Object)],
    $.prototype,
    `manualHowTo`,
    void 0
  ),
  Z(
    [W({ attribute: `disable-chrome`, type: Boolean }), Q(`design:type`, Object)],
    $.prototype,
    `disableChrome`,
    void 0
  ),
  Z(
    [W({ attribute: `disable-close`, type: Boolean }), Q(`design:type`, Object)],
    $.prototype,
    `disableClose`,
    void 0
  ),
  Z(
    [W({ attribute: `disable-android-fallback`, type: Boolean }), Q(`design:type`, Object)],
    $.prototype,
    `disableFallback`,
    void 0
  ),
  Z(
    [W({ attribute: `use-local-storage`, type: Boolean }), Q(`design:type`, Object)],
    $.prototype,
    `useLocalStorage`,
    void 0
  ),
  Z(
    [W({ attribute: `styles`, type: Object }), Q(`design:type`, Object)],
    $.prototype,
    `styles`,
    void 0
  ),
  Z([fi(), Q(`design:type`, Object)], $.prototype, `externalPromptEvent`, void 0),
  ($ = Z([(e, t) => (e.addInitializer($i), e)], $)),
  customElements.get(`pwa-install`) || customElements.define(`pwa-install`, $),
  qn(),
  Vn(),
  wn({ hideControlPanel: Qn, showControlPanel: $n, showMenuGuide: rr }),
  Wn({ hideControlPanel: Qn, showMenuGuide: rr }),
  (window.onCreateNew = Tn),
  (window.hideControlPanel = Qn),
  (window.showControlPanel = $n),
  er(),
  ir())
var { file: uo, src: fo, readonly: po, agent: mo } = d(),
  ho = uo || fo,
  go = It(po),
  _o = mo === `1` || mo === `true` || mo === ``
;((window.__agentEnabled = _o),
  _o &&
    Zn(
      async () => {
        let { createAgentPanel: e } = await import(`./agent-plugin-BpTYAMKY.js`)
        return { createAgentPanel: e }
      },
      __vite__mapDeps([0, 1]),
      import.meta.url
    ).then(({ createAgentPanel: e }) => e()))
var vo = () => {
  Zn(
    async () => {
      let { toggleAgentPanel: e } = await import(`./agent-plugin-BpTYAMKY.js`)
      return { toggleAgentPanel: e }
    },
    __vite__mapDeps([0, 1]),
    import.meta.url
  ).then(({ toggleAgentPanel: e }) => e())
}
if (
  ((window.__toggleAgentPanel = vo),
  window.addEventListener(`message`, (e) => {
    e.data?.type === `agent:toggle` && vo()
  }),
  ho)
)
  try {
    Dn(decodeURIComponent(ho), void 0, { readonly: go })
  } catch (e) {
    ;(console.warn(`Failed to decode URL, using original:`, e), Dn(ho, void 0, { readonly: go }))
  }
if (window.location.protocol !== `file:` && !Nn() && `serviceWorker` in navigator) {
  let e = !!navigator.serviceWorker.controller,
    t = !1
  ;(navigator.serviceWorker.addEventListener(`controllerchange`, () => {
    !e || t || x().fileName || ((t = !0), window.location.reload())
  }),
    window.addEventListener(`load`, () => {
      navigator.serviceWorker
        .register(`./sw.js`)
        .then((e) => {
          ;(console.log(`SW registered: `, e), e.update())
        })
        .catch((e) => {
          console.log(`SW registration failed: `, e)
        })
    }))
}
setTimeout(() => {
  let e = document.createElement(`pwa-install`)
  ;((e.id = `pwa-install`),
    e.setAttribute(`use-local-storage`, ``),
    e.setAttribute(`name`, `Document Editor`),
    e.setAttribute(`description`, `A privacy-focused, local web-based document editor.`),
    e.setAttribute(
      `install-description`,
      `Install the App for a better offline experience and quick access.`
    ))
  let t = document.querySelector(`link[rel="manifest"]`),
    n = document.querySelector(`link[rel="icon"]`)
  ;(t?.href && e.setAttribute(`manifest-url`, t.href),
    n?.href && e.setAttribute(`icon`, n.href),
    document.body.appendChild(e))
}, 1e3)
export {
  ae as A,
  ke as C,
  oe as D,
  C as E,
  ce as O,
  He as S,
  _e as T,
  Ke as _,
  ut as a,
  Ue as b,
  k as c,
  ot as d,
  Fe as f,
  Ve as g,
  tt as h,
  lt as i,
  le as k,
  O as l,
  $e as m,
  vt as n,
  at as o,
  Ge as p,
  dt as r,
  st as s,
  Zn as t,
  ct as u,
  et as v,
  Oe as w,
  D as x,
  nt as y
}
