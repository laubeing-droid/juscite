//! Adapted from leo123-tto/case-board @ 231b281ae50d01828acc7bc07cee4f50664584f9
//! Original path: src-tauri/src/team/ (mod.rs, store.rs, net.rs)
//! License: PolyForm-Noncommercial-1.0.0 (see LICENSE.txt and NOTICE)
//! Required Notice: Copyright © 2026 江苏case-ref(无锡)律师事务所 · case-ref (https://lawtools.top)
//!
//! Changes: removed Tauri AppHandle / crate::settings / crate::db::cases coupling;
//! injected plain config + thin traits for runtime identity and case snapshot export.

#[path = "mod.rs"]
pub mod team;

use std::sync::{Arc, RwLock};

use serde::{Deserialize, Serialize};
use team::TeamIdentity;

/// Plain helper configuration passed via stdin JSONL (never CLI args or env for secrets).
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct HelperConfig {
    pub db_path: String,
    pub team: Option<TeamIdentity>,
    pub lan_enabled: bool,
}

/// Snapshot projection row provided by host cases registry (whitelisted fields only).
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct CaseRecord {
    pub id: String,
    pub name: String,
    pub case_no: Option<String>,
    pub case_type: String,
    pub stage: Option<String>,
    pub workflow_status: Option<String>,
    pub agg_case_no: Option<String>,
    pub agg_resolution: Option<String>,
    pub agg_claim_amount: Option<f64>,
    pub agg_key_dates: Option<String>,
    pub next_milestone_at: Option<String>,
    pub next_milestone_type: Option<String>,
    pub case_summary: Option<String>,
    pub agg_court: Option<String>,
    pub court: Option<String>,
    pub agg_cause: Option<String>,
    pub cause: Option<String>,
    pub agg_filed_at: Option<String>,
    pub agg_plaintiffs: Option<String>,
    pub agg_defendants: Option<String>,
    pub agg_third_parties: Option<String>,
    pub execution_total: Option<f64>,
    pub execution_received: Option<f64>,
    pub execution_remaining: Option<f64>,
    pub updated_at: String,
}

/// Thin runtime context replacing Tauri AppHandle + settings.json reads/writes.
pub struct TeamRuntimeContext {
    state: RwLock<HelperConfig>,
}

impl TeamRuntimeContext {
    pub fn new(cfg: HelperConfig) -> Arc<Self> {
        Arc::new(Self {
            state: RwLock::new(cfg),
        })
    }

    pub fn read_team(&self) -> Result<Option<TeamIdentity>, String> {
        self.state
            .read()
            .map(|g| g.team.clone())
            .map_err(|_| "runtime context poisoned".into())
    }

    pub fn write_team(&self, team: Option<TeamIdentity>) -> Result<(), String> {
        let mut g = self
            .state
            .write()
            .map_err(|_| "runtime context poisoned".to_string())?;
        g.team = team;
        Ok(())
    }

    pub fn rotate_pairing_code(&self, new_code: String) -> Result<(), String> {
        let mut g = self
            .state
            .write()
            .map_err(|_| "runtime context poisoned".to_string())?;
        let Some(t) = g.team.as_mut() else {
            return Err("not in team".into());
        };
        t.pairing_code = Some(new_code);
        Ok(())
    }
}

/// Thin host-DB adapter for reading whitelisted case rows.
pub trait CaseSource: Send + Sync {
    fn list_snapshot_cases(&self) -> Result<Vec<CaseRecord>, String>;
}
