use std::collections::HashMap;
use std::fmt;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MailboxRecord {
    #[serde(default)]
    pub team_name: Option<String>,
    pub message_id: String,
    pub from_worker: String,
    pub to_worker: String,
    pub body: String,
    pub created_at: String,
    pub notified_at: Option<String>,
    pub delivered_at: Option<String>,
}

impl MailboxRecord {
    fn mark_notified(&mut self) -> Result<(), MailboxError> {
        if self.delivered_at.is_some() {
            return Err(MailboxError::AlreadyDelivered {
                message_id: self.message_id.clone(),
            });
        }
        self.notified_at = Some(now_iso());
        Ok(())
    }

    fn mark_delivered(&mut self) {
        // Retrying a durable acknowledgement must still repair its stale projection.
        if self.delivered_at.is_none() {
            self.delivered_at = Some(now_iso());
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MailboxError {
    DuplicateMessageId { message_id: String },
    NotFound { message_id: String },
    AlreadyDelivered { message_id: String },
}

impl fmt::Display for MailboxError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::DuplicateMessageId { message_id } => {
                write!(f, "mailbox message already exists: {message_id}")
            }
            Self::NotFound { message_id } => {
                write!(f, "mailbox record not found: {message_id}")
            }
            Self::AlreadyDelivered { message_id } => {
                write!(f, "mailbox message already delivered: {message_id}")
            }
        }
    }
}

impl std::error::Error for MailboxError {}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(from = "MailboxRecords")]
pub struct MailboxLog {
    records: Vec<MailboxRecord>,
    #[serde(skip)]
    index: MailboxIndex,
}

#[derive(Deserialize)]
#[serde(rename = "MailboxLog")]
struct MailboxRecords {
    records: Vec<MailboxRecord>,
}

impl From<MailboxRecords> for MailboxLog {
    fn from(MailboxRecords { records }: MailboxRecords) -> Self {
        let mut index = MailboxIndex::default();
        for (position, record) in records.iter().enumerate() {
            index.insert(record, position);
        }
        Self { records, index }
    }
}

#[derive(Debug, Clone, Copy)]
enum RecordMatch {
    Unique(usize),
    Ambiguous,
}

impl RecordMatch {
    fn unique(self) -> Option<usize> {
        match self {
            Self::Unique(position) => Some(position),
            Self::Ambiguous => None,
        }
    }
}

type RecordMatches = HashMap<String, RecordMatch>;

#[derive(Debug, Clone, Default)]
struct MailboxIndex {
    by_team: HashMap<String, RecordMatches>,
    unscoped: RecordMatches,
    by_id: RecordMatches,
}

impl MailboxIndex {
    fn insert(&mut self, record: &MailboxRecord, position: usize) {
        let scoped = match &record.team_name {
            Some(team) => self.by_team.entry(team.clone()).or_default(),
            None => &mut self.unscoped,
        };
        for matches in [scoped, &mut self.by_id] {
            matches
                .entry(record.message_id.clone())
                .and_modify(|entry| *entry = RecordMatch::Ambiguous)
                .or_insert(RecordMatch::Unique(position));
        }
    }

    fn exact(&self, team_name: Option<&str>, message_id: &str) -> Option<RecordMatch> {
        let matches = match team_name {
            Some(team) => self.by_team.get(team)?,
            None => &self.unscoped,
        };
        matches.get(message_id).copied()
    }
}

impl MailboxLog {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn create(
        &mut self,
        team_name: Option<String>,
        message_id: impl Into<String>,
        from_worker: impl Into<String>,
        to_worker: impl Into<String>,
        body: impl Into<String>,
    ) -> Result<(), MailboxError> {
        let message_id = message_id.into();
        let duplicate = if let Some(team) = team_name.as_deref() {
            self.index.unscoped.contains_key(&message_id) || self.contains(Some(team), &message_id)
        } else {
            self.index.by_id.contains_key(&message_id)
        };
        if duplicate {
            return Err(MailboxError::DuplicateMessageId { message_id });
        }
        self.replay_create(team_name, message_id, from_worker, to_worker, body);
        Ok(())
    }

    pub(crate) fn replay_create(
        &mut self,
        team_name: Option<String>,
        message_id: impl Into<String>,
        from_worker: impl Into<String>,
        to_worker: impl Into<String>,
        body: impl Into<String>,
    ) {
        let record = MailboxRecord {
            team_name,
            message_id: message_id.into(),
            from_worker: from_worker.into(),
            to_worker: to_worker.into(),
            body: body.into(),
            created_at: now_iso(),
            notified_at: None,
            delivered_at: None,
        };
        self.index.insert(&record, self.records.len());
        self.records.push(record);
    }

    pub fn mark_notified(
        &mut self,
        message_id: &str,
        team_name: Option<&str>,
    ) -> Result<Option<String>, MailboxError> {
        let record = self.find_mut(message_id, team_name)?;
        record.mark_notified()?;
        Ok(record.team_name.clone())
    }

    pub fn mark_delivered(
        &mut self,
        message_id: &str,
        team_name: Option<&str>,
    ) -> Result<Option<String>, MailboxError> {
        let record = self.find_mut(message_id, team_name)?;
        record.mark_delivered();
        Ok(record.team_name.clone())
    }

    pub(crate) fn replay_notified(
        &mut self,
        message_id: &str,
        team_name: Option<&str>,
        has_projection: bool,
    ) {
        if let Some(record) = self.record_for_acknowledgement(message_id, team_name, true) {
            if !has_projection || (record.notified_at.is_none() && record.delivered_at.is_none()) {
                let _ = record.mark_notified();
            }
        }
    }

    pub(crate) fn replay_delivered(&mut self, message_id: &str, team_name: Option<&str>) {
        if let Some(record) = self.record_for_acknowledgement(message_id, team_name, true) {
            record.mark_delivered();
        }
    }

    pub fn records(&self) -> &[MailboxRecord] {
        &self.records
    }

    pub(crate) fn contains(&self, team_name: Option<&str>, message_id: &str) -> bool {
        self.index.exact(team_name, message_id).is_some()
    }

    pub(crate) fn recoverable_body(
        &self,
        team_name: Option<&str>,
        message_id: &str,
    ) -> Option<&str> {
        let position = self.index.exact(team_name, message_id)?.unique()?;
        let body = self.records[position].body.as_str();
        (!body.is_empty()).then_some(body)
    }

    pub(crate) fn recover_body(&mut self, team_name: Option<&str>, message_id: &str, body: &str) {
        let Some(RecordMatch::Unique(position)) = self.index.exact(team_name, message_id) else {
            return;
        };
        let record = &mut self.records[position];
        if record.body.is_empty() && !body.is_empty() {
            record.body = body.to_string();
        }
    }

    fn record_for_acknowledgement(
        &mut self,
        message_id: &str,
        team_name: Option<&str>,
        replay: bool,
    ) -> Option<&mut MailboxRecord> {
        if let Some(team) = team_name {
            if let Some(scoped) = self.index.exact(Some(team), message_id) {
                let position = scoped.unique()?;
                return Some(&mut self.records[position]);
            }
        }

        // Only an old unscoped event can select a scoped record by ID alone.
        let position = self.index.by_id.get(message_id)?.unique()?;
        let record = &mut self.records[position];
        (record.team_name.is_none() || (replay && team_name.is_none())).then_some(record)
    }

    fn find_mut(
        &mut self,
        message_id: &str,
        team_name: Option<&str>,
    ) -> Result<&mut MailboxRecord, MailboxError> {
        self.record_for_acknowledgement(message_id, team_name, false)
            .ok_or_else(|| MailboxError::NotFound {
                message_id: message_id.to_string(),
            })
    }
}

fn now_iso() -> String {
    use std::time::SystemTime;
    let duration = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .unwrap_or_default();
    let secs = duration.as_secs();
    let millis = duration.subsec_millis();
    let days = secs / 86400;
    let remaining = secs % 86400;
    let hours = remaining / 3600;
    let minutes = (remaining % 3600) / 60;
    let seconds = remaining % 60;
    let (year, month, day) = epoch_days_to_date(days);
    format!("{year:04}-{month:02}-{day:02}T{hours:02}:{minutes:02}:{seconds:02}.{millis:03}Z")
}

fn epoch_days_to_date(total_days: u64) -> (u64, u64, u64) {
    let mut days = total_days;
    let mut year = 1970u64;
    loop {
        let days_in_year = if is_leap(year) { 366 } else { 365 };
        if days < days_in_year {
            break;
        }
        days -= days_in_year;
        year += 1;
    }
    let leap = is_leap(year);
    let month_days: [u64; 12] = [
        31,
        if leap { 29 } else { 28 },
        31,
        30,
        31,
        30,
        31,
        31,
        30,
        31,
        30,
        31,
    ];
    let mut month = 1u64;
    for &md in &month_days {
        if days < md {
            break;
        }
        days -= md;
        month += 1;
    }
    (year, month, days + 1)
}

#[allow(unknown_lints, clippy::manual_is_multiple_of)]
fn is_leap(year: u64) -> bool {
    year % 4 == 0 && (year % 100 != 0 || year % 400 == 0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn create_adds_record_with_timestamp() {
        let mut log = MailboxLog::new();
        log.create(None, "msg-1", "worker-a", "worker-b", "hello")
            .unwrap();
        assert_eq!(log.records().len(), 1);
        let r = &log.records()[0];
        assert_eq!(r.message_id, "msg-1");
        assert_eq!(r.from_worker, "worker-a");
        assert_eq!(r.to_worker, "worker-b");
        assert_eq!(r.body, "hello");
        assert!(!r.created_at.is_empty());
        assert!(r.notified_at.is_none());
        assert!(r.delivered_at.is_none());
    }

    #[test]
    fn create_rejects_duplicate_team_ids_but_allows_cross_team_reuse() {
        let mut log = MailboxLog::new();
        log.create(Some("alpha".into()), "same-id", "a", "worker-1", "alpha")
            .unwrap();
        assert!(matches!(
            log.create(
                Some("alpha".into()),
                "same-id",
                "b",
                "worker-1",
                "duplicate"
            ),
            Err(MailboxError::DuplicateMessageId { .. })
        ));
        log.create(Some("beta".into()), "same-id", "b", "worker-1", "beta")
            .unwrap();
        assert_eq!(log.records().len(), 2);
        assert_eq!(log.records()[0].team_name.as_deref(), Some("alpha"));
        assert_eq!(log.records()[1].team_name.as_deref(), Some("beta"));
    }

    #[test]
    fn mark_notified_sets_timestamp() {
        let mut log = MailboxLog::new();
        log.create(None, "msg-1", "a", "b", "body").unwrap();
        log.mark_notified("msg-1", None).unwrap();
        assert!(log.records()[0].notified_at.is_some());
    }

    #[test]
    fn mark_delivered_sets_timestamp() {
        let mut log = MailboxLog::new();
        log.create(None, "msg-1", "a", "b", "body").unwrap();
        log.mark_delivered("msg-1", None).unwrap();
        assert!(log.records()[0].delivered_at.is_some());
    }

    #[test]
    fn mark_notified_not_found() {
        let mut log = MailboxLog::new();
        let err = log.mark_notified("nonexistent", None).unwrap_err();
        assert!(matches!(err, MailboxError::NotFound { .. }));
    }

    #[test]
    fn mark_delivered_not_found() {
        let mut log = MailboxLog::new();
        let err = log.mark_delivered("nonexistent", None).unwrap_err();
        assert!(matches!(err, MailboxError::NotFound { .. }));
    }

    #[test]
    fn mark_notified_already_delivered_errors() {
        let mut log = MailboxLog::new();
        log.create(None, "msg-1", "a", "b", "body").unwrap();
        log.mark_delivered("msg-1", None).unwrap();
        let err = log.mark_notified("msg-1", None).unwrap_err();
        assert!(matches!(err, MailboxError::AlreadyDelivered { .. }));
    }

    #[test]
    fn mark_delivered_twice_preserves_timestamp_and_scope_checks() {
        let mut log = MailboxLog::new();
        log.create(Some("alpha".into()), "msg-1", "a", "b", "body")
            .unwrap();
        log.mark_delivered("msg-1", Some("alpha")).unwrap();
        let timestamp = log.records()[0].delivered_at.clone();
        assert_eq!(
            log.mark_delivered("msg-1", Some("alpha")).unwrap(),
            Some("alpha".into())
        );
        assert_eq!(log.records()[0].delivered_at, timestamp);
        for team in [None, Some("beta")] {
            assert!(log.mark_delivered("msg-1", team).is_err());
        }
    }

    #[test]
    fn ambiguous_mailbox_ids_cannot_be_acknowledged() {
        for scopes in [
            vec![None, None],
            vec![Some("beta".to_string()), Some("beta".to_string())],
        ] {
            let mut log = MailboxLog::new();
            for scope in scopes {
                log.replay_create(scope, "duplicate", "leader-fixed", "worker-1", "body");
            }
            for team in [None, Some("alpha"), Some("beta")] {
                assert!(log.mark_notified("duplicate", team).is_err());
                assert!(log.mark_delivered("duplicate", team).is_err());
            }
            assert!(log
                .records()
                .iter()
                .all(|record| record.notified_at.is_none() && record.delivered_at.is_none()));
        }
    }

    #[test]
    fn full_lifecycle() {
        let mut log = MailboxLog::new();
        log.create(None, "msg-1", "worker-a", "worker-b", "task payload")
            .unwrap();
        log.mark_notified("msg-1", None).unwrap();
        log.mark_delivered("msg-1", None).unwrap();

        let r = &log.records()[0];
        assert!(r.notified_at.is_some());
        assert!(r.delivered_at.is_some());
    }

    #[test]
    fn multiple_messages() {
        let mut log = MailboxLog::new();
        log.create(None, "msg-1", "a", "b", "first").unwrap();
        log.create(None, "msg-2", "b", "a", "second").unwrap();
        assert_eq!(log.records().len(), 2);
        log.mark_delivered("msg-2", None).unwrap();
        assert!(log.records()[1].delivered_at.is_some());
        assert!(log.records()[0].delivered_at.is_none());
    }

    #[test]
    fn serialization_round_trip() {
        let mut log = MailboxLog::new();
        log.create(None, "msg-1", "a", "b", "payload").unwrap();
        log.mark_notified("msg-1", None).unwrap();
        let json = serde_json::to_string(&log).unwrap();
        let mut deserialized: MailboxLog = serde_json::from_str(&json).unwrap();
        assert_eq!(log.records(), deserialized.records());
        assert!(matches!(
            deserialized.create(Some("alpha".into()), "msg-1", "a", "b", "duplicate"),
            Err(MailboxError::DuplicateMessageId { .. })
        ));
    }
}
