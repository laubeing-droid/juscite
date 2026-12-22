//! Stdio/JSONL helper entry for Juscite @juscite/dsh-cases team LAN relay.
//! Derived from leo123-tto/case-board @ 231b281ae50d01828acc7bc07cee4f50664584f9
//! License: PolyForm-Noncommercial-1.0.0 (see LICENSE.txt and NOTICE)
//! Required Notice: Copyright © 2026 江苏case-ref(无锡)律师事务所 · case-ref (https://lawtools.top)
//!
//! Protocol: one JSON object per line on stdin; one JSON event per line on stdout.
//! Secrets (`team_secret`) are accepted ONLY in stdin `init` command and NEVER echoed.

use case-ref_team::team::{net, TeamIdentity};
use case-ref_team::{HelperConfig, TeamRuntimeContext};
use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

#[derive(Debug, Deserialize)]
#[serde(tag = "cmd", rename_all = "snake_case")]
enum Command {
    Init {
        db_path: String,
        #[serde(default)]
        team: Option<TeamIdentity>,
        #[serde(default)]
        lan_enabled: bool,
    },
    Start,
    Stop,
    Sync,
    Discover,
    Status,
    RotatePairing {
        code: String,
    },
}

#[derive(Debug, Serialize)]
struct Event {
    event: &'static str,
    ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    port: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    listening: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    data: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

async fn emit(out: &mut tokio::io::Stdout, ev: &Event) {
    if let Ok(line) = serde_json::to_string(ev) {
        let _ = out.write_all(line.as_bytes()).await;
        let _ = out.write_all(b"\n").await;
        let _ = out.flush().await;
    }
}

#[tokio::main]
async fn main() {
    let stdin = BufReader::new(tokio::io::stdin());
    let mut lines = stdin.lines();
    let mut stdout = tokio::io::stdout();

    let mut ctx: Option<std::sync::Arc<TeamRuntimeContext>> = None;
    let mut pool: Option<SqlitePool> = None;
    let mut running: Option<net::TeamNet> = None;

    while let Ok(Some(line)) = lines.next_line().await {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let cmd: Command = match serde_json::from_str(trimmed) {
            Ok(c) => c,
            Err(e) => {
                emit(
                    &mut stdout,
                    &Event {
                        event: "error",
                        ok: false,
                        port: None,
                        listening: Some(running.is_some()),
                        data: None,
                        error: Some(format!("invalid command: {e}")),
                    },
                )
                .await;
                continue;
            }
        };

        match cmd {
            Command::Init {
                db_path,
                team,
                lan_enabled,
            } => {
                let url = format!("sqlite://{db_path}");
                match SqlitePool::connect(&url).await {
                    Ok(p) => {
                        pool = Some(p);
                        ctx = Some(TeamRuntimeContext::new(HelperConfig {
                            db_path,
                            team,
                            lan_enabled,
                        }));
                        emit(
                            &mut stdout,
                            &Event {
                                event: "ready",
                                ok: true,
                                port: running.as_ref().map(|r| r.port),
                                listening: Some(running.is_some()),
                                data: None,
                                error: None,
                            },
                        )
                        .await;
                    }
                    Err(e) => {
                        emit(
                            &mut stdout,
                            &Event {
                                event: "error",
                                ok: false,
                                port: None,
                                listening: Some(false),
                                data: None,
                                error: Some(format!("db connect failed: {e}")),
                            },
                        )
                        .await;
                    }
                }
            }
            Command::Start => {
                if let (Some(c), Some(p)) = (ctx.clone(), pool.clone()) {
                    if let Some(old) = running.take() {
                        old.shutdown();
                    }
                    match net::start_with_ctx(p, c).await {
                        Ok(n) => {
                            let port = n.port;
                            running = Some(n);
                            emit(
                                &mut stdout,
                                &Event {
                                    event: "started",
                                    ok: true,
                                    port: Some(port),
                                    listening: Some(true),
                                    data: None,
                                    error: None,
                                },
                            )
                            .await;
                        }
                        Err(e) => {
                            emit(
                                &mut stdout,
                                &Event {
                                    event: "error",
                                    ok: false,
                                    port: None,
                                    listening: Some(false),
                                    data: None,
                                    error: Some(e),
                                },
                            )
                            .await;
                        }
                    }
                } else {
                    emit(
                        &mut stdout,
                        &Event {
                            event: "error",
                            ok: false,
                            port: None,
                            listening: Some(false),
                            data: None,
                            error: Some("not initialized".into()),
                        },
                    )
                    .await;
                }
            }
            Command::Stop => {
                if let Some(n) = running.take() {
                    n.shutdown();
                }
                emit(
                    &mut stdout,
                    &Event {
                        event: "stopped",
                        ok: true,
                        port: None,
                        listening: Some(false),
                        data: None,
                        error: None,
                    },
                )
                .await;
            }
            Command::Sync => {
                if let (Some(c), Some(p)) = (ctx.clone(), pool.clone()) {
                    match net::sync_round_with_ctx(&p, &c).await {
                        Ok(report) => {
                            emit(
                                &mut stdout,
                                &Event {
                                    event: "sync_report",
                                    ok: true,
                                    port: running.as_ref().map(|r| r.port),
                                    listening: Some(running.is_some()),
                                    data: serde_json::to_value(report).ok(),
                                    error: None,
                                },
                            )
                            .await;
                        }
                        Err(e) => {
                            emit(
                                &mut stdout,
                                &Event {
                                    event: "error",
                                    ok: false,
                                    port: running.as_ref().map(|r| r.port),
                                    listening: Some(running.is_some()),
                                    data: None,
                                    error: Some(e),
                                },
                            )
                            .await;
                        }
                    }
                }
            }
            Command::Discover => match net::discover_teams().await {
                Ok(teams) => {
                    emit(
                        &mut stdout,
                        &Event {
                            event: "discovered",
                            ok: true,
                            port: running.as_ref().map(|r| r.port),
                            listening: Some(running.is_some()),
                            data: serde_json::to_value(teams).ok(),
                            error: None,
                        },
                    )
                    .await;
                }
                Err(e) => {
                    emit(
                        &mut stdout,
                        &Event {
                            event: "error",
                            ok: false,
                            port: running.as_ref().map(|r| r.port),
                            listening: Some(running.is_some()),
                            data: None,
                            error: Some(e),
                        },
                    )
                    .await;
                }
            },
            Command::Status => {
                emit(
                    &mut stdout,
                    &Event {
                        event: "status",
                        ok: true,
                        port: running.as_ref().map(|r| r.port),
                        listening: Some(running.is_some()),
                        data: None,
                        error: None,
                    },
                )
                .await;
            }
            Command::RotatePairing { code } => {
                if let Some(c) = ctx.as_ref() {
                    let res = c.rotate_pairing_code(code);
                    emit(
                        &mut stdout,
                        &Event {
                            event: "pairing_rotated",
                            ok: res.is_ok(),
                            port: running.as_ref().map(|r| r.port),
                            listening: Some(running.is_some()),
                            data: None,
                            error: res.err(),
                        },
                    )
                    .await;
                }
            }
        }
    }

    if let Some(n) = running.take() {
        n.shutdown();
    }
}
