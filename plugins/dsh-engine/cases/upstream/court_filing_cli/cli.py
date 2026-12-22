"""法院「一张网」在线立案 CLI 主入口。

用法:
    python -m court_filing_cli \\
        --account 13800138000 \\
        --password xxx \\
        --filing-type civil \\
        --case-data /path/to/case_data.json \\
        --materials /path/to/materials.json \\
        --output-dir /tmp/court_filing/job1 \\
        [--cookie-dir ~/.case-ref/court_filing_cookies] \\
        [--headless] \\
        [--captcha-mode auto] \\
        [--save-screenshot]

退出码:
    0 = 已到预览页（未提交）
    1 = 失败（详情见 stderr + 最后一条 stdout 事件）
    2 = 参数错误
"""
import sys as _sys
from pathlib import Path as _Path
_PKG_ROOT = str(_Path(__file__).resolve().parent.parent)
if _PKG_ROOT not in _sys.path:
    _sys.path.insert(0, _PKG_ROOT)

import argparse
import json
import logging
import os
import sys
import time

from court_filing_cli.progress import EXIT_SUCCESS, EXIT_FAILURE, EXIT_ARG_ERROR, emit, emit_result
from court_filing_cli.schemas import CaseData, load_case_data, load_materials, validate_case_data


# ────────────────────────── Logging 配置 ──────────────────────────

def _configure_logging(level: str = "INFO") -> None:
    """配置 logging：所有日志输出到 stderr（stdout 只写 JSONL，给 Rust 读）。"""
    root = logging.getLogger("court_filing_cli")
    root.setLevel(getattr(logging, level.upper(), logging.INFO))
    handler = logging.StreamHandler(sys.stderr)
    handler.setFormatter(logging.Formatter("[%(asctime)s] %(name)s %(levelname)s: %(message)s", datefmt="%H:%M:%S"))
    root.addHandler(handler)

    # 防止库的日志泄露到 stdout
    for lib in ("playwright", "ddddocr", "urllib3", "httpx", "httpcore"):
        lib_logger = logging.getLogger(lib)
        lib_logger.setLevel(logging.WARNING)
        lib_logger.addHandler(handler)


# ────────────────────────── 主流程 ──────────────────────────

def run_login(args: argparse.Namespace) -> None:
    """M1：仅登录，用于验证登录流程 + Cookie 持久化。"""
    from court_filing_cli.cookie_service import CookieService
    from court_filing_cli.browser import create_browser
    from court_filing_cli.sites.court_zxfw import CourtZxfwService
    from court_filing_cli.progress import emit

    output_dir = args.output_dir
    cookie_dir = args.cookie_dir
    debug_dir = output_dir if args.save_screenshot else None

    cookie_service = None
    if cookie_dir:
        safe_account = args.account.replace("@", "_at_").replace("/", "_")
        cookie_path = os.path.join(cookie_dir, f"court_zxfw_{safe_account}.json")
        cookie_service = CookieService(storage_path=cookie_path)

    # 构建验证码识别器
    from court_filing_cli.captcha_manual import AutoDegradingRecognizer, ManualCaptchaRecognizer
    if args.captcha_mode == "manual":
        captcha_recognizer = ManualCaptchaRecognizer(output_dir=output_dir, task_id="login-test")
    else:
        captcha_recognizer = AutoDegradingRecognizer(output_dir=output_dir, max_auto_attempts=3)

    emit("system", "cli.started", f"CLI 启动 (login-only mode)", captcha_mode=args.captcha_mode)

    try:
        with create_browser(headless=args.headless) as (page, context):
            service = CourtZxfwService(
                page=page,
                context=context,
                cookie_service=cookie_service,
                captcha_recognizer=captcha_recognizer,
                debug_dir=debug_dir,
            )

            max_retries = 10 if args.captcha_mode == "auto" else 3
            emit("login", "login.start", "正在登录一张网...")
            result = service.login(
                account=args.account,
                password=args.password,
                max_captcha_retries=max_retries,
                save_debug=args.save_screenshot,
            )

            if result.get("success"):
                msg = result.get("message", "登录成功")
                if result.get("used_cookie"):
                    emit("login", "login.success", msg, used_cookie=True)
                else:
                    emit("login", "login.success", msg)
                emit_result(True, msg, url=result.get("url"))
            else:
                msg = result.get("message", "登录失败")
                emit("login", "login.failed", msg, level="error")
                emit_result(False, msg)

    except Exception as e:
        emit("system", "cli.error", f"CLI 异常: {e}", level="error", traceback=str(e))
        emit_result(False, f"CLI 异常: {e}")
        sys.exit(EXIT_FAILURE)


def run_filing(args: argparse.Namespace) -> None:
    """立案主流程（登录 + 民事6步/执行5步 → 到预览页）。"""
    from court_filing_cli.runner import run_filing as _run
    from court_filing_cli.schemas import load_case_data, load_materials, validate_case_data

    emit("system", "cli.started", "CLI 启动 (filing mode)")

    case_data = load_case_data(args.case_data)
    errors = validate_case_data(case_data)
    if errors:
        for err in errors:
            emit("system", "cli.error", f"校验失败: {err}", level="error")
        sys.exit(EXIT_ARG_ERROR)

    materials = {}
    if args.materials:
        materials = load_materials(args.materials)

    emit("system", "cli.info", f"立案类型: {case_data.filing_type}, 法院: {case_data.court_name}")
    emit("system", "cli.info", f"原告: {len(case_data.plaintiffs)}, 被告: {len(case_data.defendants)}, 律师: {len(case_data.agents)}")
    emit("system", "cli.info", f"材料槽位: {list(materials.keys())}")

    result = _run(
        case_data=case_data,
        materials=materials,
        account=args.account,
        password=args.password,
        output_dir=args.output_dir,
        cookie_dir=args.cookie_dir,
        headless=args.headless,
        save_screenshot=args.save_screenshot,
        captcha_mode=args.captcha_mode,
    )

    success = result.get("success", False)
    msg = result.get("message", "")
    emit_result(success, msg, timing=result.get("timing"), url=result.get("url"))
    sys.exit(EXIT_SUCCESS if success else EXIT_FAILURE)


# ────────────────────────── CLI 参数 ──────────────────────────

def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="court_filing_cli",
        description="法院「一张网」在线立案 CLI（element-templates独立抽取版）",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog="示例:\n"
               "  python -m court_filing_cli --account 13800138000 --password xxx "
               "--output-dir /tmp/test\n"
               "  python -m court_filing_cli --account 13800138000 --password xxx "
               "--filing-type civil --case-data case.json --materials mats.json "
               "--output-dir /tmp/job1 --cookie-dir ~/.case-ref/cookies\n",
    )

    # 账号密码（支持 stdin JSON，不进 argv/日志/JSONL）
    parser.add_argument("--account", default="", help="一张网账号（建议改用 --credentials-stdin 避免进入 argv）")
    parser.add_argument("--password", default="", help="一张网密码（建议改用 --credentials-stdin 避免进入 argv）")
    parser.add_argument("--credentials-stdin", action="store_true",
                        help="从 stdin 读取 JSON {\"account\": \"...\", \"password\": \"...\"}，避免凭据出现在 argv")
    parser.add_argument("--fixture", help="离线合成站点 fixture JSON 路径（不启动真实浏览器/不联网）")
    parser.add_argument("--manual-address-confirmed", action="store_true",
                        help="用户已人工确认邮寄/电子送达地址（未指定则绝不自动选首地址）")
    parser.add_argument("--manual-seal-confirmed", action="store_true",
                        help="用户已人工确认签章引入（未指定则签章调用计数保持为 0）")
    parser.add_argument("--retry-failed-only", action="store_true",
                        help="恢复模式：仅重试上次失败的槽位或材料项")
    parser.add_argument("--task-id", default="", help="任务 ID（用于验证码握手与 round 绑定）")

    # 模式
    parser.add_argument("--login-only", action="store_true",
                        help="仅登录验证（不立案，M1 测试用）")
    parser.add_argument("--filing-type", choices=["civil", "execution"], default="civil",
                        help="立案类型：civil=民事一审, execution=申请执行 (默认 civil)")
    parser.add_argument("--case-data", help="case_data.json 路径（filing 模式必填）")
    parser.add_argument("--materials", help="materials.json 路径（filing 模式可选）")

    # 输出
    parser.add_argument("--output-dir", default="", help="输出目录（截图/进度/日志）")
    parser.add_argument("--cookie-dir", help="Cookie 存储目录（不传则不持久化 Cookie）")

    # 浏览器
    parser.add_argument("--headless", action="store_true",
                        help="无头模式（默认关闭，肉眼可见浏览器便于人工兜底验证码）")
    parser.add_argument("--save-screenshot", action="store_true",
                        help="保存每步截图到 output_dir（调试用）")

    # 验证码
    parser.add_argument("--captcha-mode", choices=["auto", "manual"], default="auto",
                        help="验证码模式：auto=ddddocr 自动（失败降级 manual）, manual=直接人工 (默认 auto)")

    # 日志
    parser.add_argument("--log-level", default="INFO", choices=["DEBUG", "INFO", "WARNING", "ERROR"],
                        help="日志级别 (默认 INFO)")
    parser.add_argument("--version", action="version", version="%(prog)s 0.1.0")

    return parser


def _read_credentials_from_stdin() -> tuple[str, str]:
    raw = sys.stdin.read().strip()
    if not raw:
        return "", ""
    data = json.loads(raw)
    if not isinstance(data, dict):
        raise ValueError("stdin 凭据必须为 JSON 对象")
    return str(data.get("account") or ""), str(data.get("password") or "")


def _run_fixture(args: argparse.Namespace) -> int:
    """离线合成站点执行器：验证民事/执行多当事人多材料、验证码握手、失败非零退出、签章计数 0、preview 保持。"""
    from pathlib import Path
    fixture_path = Path(args.fixture)
    if not fixture_path.exists():
        emit("system", "cli.error", f"fixture 不存在: {fixture_path}", level="error")
        return EXIT_ARG_ERROR

    fixture = json.loads(fixture_path.read_text(encoding="utf-8"))
    out_dir = Path(args.output_dir) if args.output_dir else fixture_path.parent / "fixture_out"
    out_dir.mkdir(parents=True, exist_ok=True)
    task_id = args.task_id or str(fixture.get("task_id") or "fixture-task")

    case_data = fixture.get("case_data") or {}
    filing_type = str(case_data.get("filing_type") or args.filing_type or "civil")
    materials = fixture.get("materials") or {}
    simulate = fixture.get("simulate") or {}
    completed_slots = set(str(s) for s in (fixture.get("completed_slots") or []))
    emit("system", "cli.started", f"CLI 启动 (offline fixture mode: {filing_type})", task_id=task_id, filing_type=filing_type)

    # 凭据只走内存，绝不回显到 stdout/stderr/诊断文件
    account, password = "", ""
    if args.credentials_stdin:
        account, password = _read_credentials_from_stdin()
    else:
        account, password = args.account, args.password
    if not account or not password:
        emit("system", "cli.error", "缺少账号或密码（请经 --credentials-stdin 提供）", level="error")
        return EXIT_ARG_ERROR
    emit("login", "login.start", "离线合成登录开始", has_credentials=True)

    # 验证码两轮握手验证（严格校验 task_id+round，丢弃旧答案，不落答案明文）
    captcha_rounds = int(simulate.get("captcha_rounds") or 0)
    if captcha_rounds > 0:
        from court_filing_cli.captcha_manual import ManualCaptchaRecognizer
        rec = ManualCaptchaRecognizer(
            output_dir=str(out_dir),
            task_id=task_id,
            timeout=int(simulate.get("captcha_timeout") or 5),
            poll_interval=float(simulate.get("captcha_poll_interval") or 0.1),
        )
        answers = fixture.get("captcha_answers") or []
        for idx in range(captcha_rounds):
            if idx < len(answers) and isinstance(answers[idx], dict):
                ans_file = out_dir / "captcha_answer.json"
                ans_file.write_text(json.dumps(answers[idx], ensure_ascii=False), encoding="utf-8")
            got = rec.recognize(f"synthetic-captcha-round-{idx + 1}".encode("utf-8"))
            if not got:
                emit("captcha", "captcha.failed", f"第 {idx + 1} 轮验证码未通过（拒绝旧答案或超时）", level="error", round=idx + 1, task_id=task_id)
                emit_result(False, f"验证码第 {idx + 1} 轮未通过", stage="captcha", round=idx + 1)
                return EXIT_FAILURE
            emit("captcha", "captcha.round_ok", f"第 {idx + 1} 轮验证码校验通过", round=idx + 1, task_id=task_id)

    emit("login", "login.success", "离线合成登录成功（未联网）")

    # 字段校验：未知金额保留空（绝不填 0），同名联系人按稳定 ID
    unknown_fields: list[str] = []
    if filing_type == "civil" and case_data.get("target_amount") in (None, ""):
        unknown_fields.append("target_amount")
    if case_data.get("execution_amount") in (None, "") and filing_type == "execution":
        unknown_fields.append("execution_amount")
    for grp in ("plaintiffs", "defendants", "third_parties"):
        for p in case_data.get(grp) or []:
            if not isinstance(p, dict):
                continue
            if not p.get("id"):
                unknown_fields.append(f"{grp}.missing_stable_id")
            if not p.get("phone"):
                unknown_fields.append(f"{grp}:{p.get('name', '')}.phone")
    emit("playwright", "fields.validated", "字段映射与未知项检查完成", unknown_fields=unknown_fields, filled_zero_for_unknown=False)

    # 上传材料槽位（模拟缺槽位 / 上传失败 → 停在该步非零退出）
    missing_slot = simulate.get("missing_slot")
    fail_slot = simulate.get("fail_upload_slot")
    uploaded_files: list[dict[str, str]] = []
    for slot, items in materials.items():
        if args.retry_failed_only and str(slot) in completed_slots:
            emit("playwright", "upload.skipped_completed", f"恢复模式跳过已完成槽位: {slot}", slot=str(slot))
            continue
        if missing_slot is not None and str(slot) == str(missing_slot):
            emit("playwright", "upload.slot_missing", f"未找到可用上传槽位: slot={slot}", level="error", slot=str(slot))
            emit_result(False, f"未找到上传槽位: {slot}", failed_slot=str(slot), stage="upload")
            return EXIT_FAILURE
        for entry in items or []:
            if isinstance(entry, (list, tuple)) and len(entry) >= 2:
                fpath, orig_name = str(entry[0]), str(entry[1])
            else:
                fpath, orig_name = str(entry), str(entry)
            if fail_slot is not None and str(slot) == str(fail_slot):
                emit("playwright", "upload.failed", f"文件上传失败: slot={slot} name={orig_name}", level="error", slot=str(slot), name=orig_name)
                emit_result(False, f"文件上传失败: slot={slot}", failed_slot=str(slot), stage="upload")
                return EXIT_FAILURE
            uploaded_files.append({"slot": str(slot), "path": fpath, "original_name": orig_name})
            emit("playwright", "upload.ok", f"槽位 {slot} 上传完成: {orig_name}", slot=str(slot), original_name=orig_name)

    # 送达地址确认与签章：默认绝不自动点击，签章调用计数为 0
    seal_call_count = 0
    address_confirmed = bool(args.manual_address_confirmed)
    if args.manual_seal_confirmed:
        seal_call_count = 1
    emit("playwright", "manual_gates", "人工确认门禁状态", address_confirmed=address_confirmed, seal_call_count=seal_call_count, auto_submit=False)

    # DOM 未到达 preview → 停在该步非零退出
    if simulate.get("dom_not_preview"):
        emit("playwright", "preview.not_reached", "DOM 未到达预览页，停止等待人工排查", level="error")
        emit_result(False, "DOM 未到达预览页", stage="preview", submitted=False, receipt=None, seal_call_count=seal_call_count)
        return EXIT_FAILURE

    # 到达预览页：未提交，无回执，浏览器保持待人工操作
    session_id = f"sess-{task_id}"
    emit(
        "playwright",
        "preview.reached",
        "已到预览页，请律师在官方界面完成送达地址、签章与最终提交",
        session_id=session_id,
        browser_kept_open=True,
        submitted=False,
        receipt=None,
        seal_call_count=seal_call_count,
        uploaded_count=len(uploaded_files),
        unknown_fields=unknown_fields,
    )
    emit_result(
        True,
        "已到预览页（未提交，待人工确认送达地址/签章/提交）",
        session_id=session_id,
        browser_kept_open=True,
        submitted=False,
        receipt=None,
        seal_call_count=seal_call_count,
        uploaded_files=uploaded_files,
        unknown_fields=unknown_fields,
    )
    return EXIT_SUCCESS


def main() -> None:
    parser = build_parser()
    args = parser.parse_args()

    _configure_logging(args.log_level)

    if args.fixture:
        sys.exit(_run_fixture(args))

    if not args.output_dir:
        emit("system", "cli.error", "需要 --output-dir", level="error")
        sys.exit(EXIT_ARG_ERROR)
    os.makedirs(args.output_dir, exist_ok=True)

    if args.credentials_stdin:
        try:
            acc, pwd = _read_credentials_from_stdin()
        except Exception as e:
            emit("system", "cli.error", f"读取 stdin 凭据失败: {e}", level="error")
            sys.exit(EXIT_ARG_ERROR)
        args.account = acc
        args.password = pwd

    if not args.account or not args.password:
        emit("system", "cli.error", "缺少账号或密码（请经 --credentials-stdin 提供）", level="error")
        sys.exit(EXIT_ARG_ERROR)

    emit("system", "cli.params", f"headless={args.headless}, captcha_mode={args.captcha_mode}, "
         f"output_dir={args.output_dir}, cookie_dir={args.cookie_dir}, creds_via={'stdin' if args.credentials_stdin else 'argv'}")

    if args.login_only:
        run_login(args)
    else:
        if not args.case_data:
            emit("system", "cli.error", "filing 模式需要 --case-data", level="error")
            sys.exit(EXIT_ARG_ERROR)
        run_filing(args)


if __name__ == "__main__":
    main()
