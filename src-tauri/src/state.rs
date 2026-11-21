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
        #[cfg(debug_assertions)]
        let t0 = std::time::Instant::now();
        let db = Arc::new(DatabaseService::new());
        #[cfg(debug_assertions)]
        let t_db = t0.elapsed();

        let covers_dir = db.covers_dir();
        let metadata = Arc::new(MetadataService::new(covers_dir));
        #[cfg(debug_assertions)]
        let t_meta = t0.elapsed();

        let process = Arc::new(ProcessService::new(Arc::clone(&db)));
        #[cfg(debug_assertions)]
        let t_proc = t0.elapsed();

        let telemetry = Arc::new(TelemetryService::new());
        #[cfg(debug_assertions)]
        let t_telem = t0.elapsed();

        #[cfg(debug_assertions)]
        eprintln!(
            "[STARTUP-PROFILE] AppState breakdown: db={:?}, meta={:?}, proc={:?}, telem={:?}, total={:?}",
            t_db, t_meta - t_db, t_proc - t_meta, t_telem - t_proc, t_telem
        );

        Self {
            db,
            metadata,
            process,
            telemetry,
        }
    }
}
