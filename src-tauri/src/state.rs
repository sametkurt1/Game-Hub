use std::sync::Arc;
use crate::services::database::DatabaseService;
use crate::services::metadata::MetadataService;
use crate::services::process::ProcessService;
use crate::services::telemetry::TelemetryService;

pub struct AppState {
    pub db: Arc<DatabaseService>,
    pub metadata: Arc<MetadataService>,
    pub process: Arc<ProcessService>,
    pub telemetry: Arc<TelemetryService>,
}

impl AppState {
    pub fn new() -> Self {
        let db = Arc::new(DatabaseService::new());
        let covers_dir = db.covers_dir();
        let metadata = Arc::new(MetadataService::new(covers_dir));
        let process = Arc::new(ProcessService::new(Arc::clone(&db)));
        let telemetry = Arc::new(TelemetryService::new());

        Self {
            db,
            metadata,
            process,
            telemetry,
        }
    }
}
