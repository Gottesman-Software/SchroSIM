use eframe::egui;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Command;

const RECOMMENDED_BACKEND: &str = "hybrid";
const RECOMMENDED_COMPILER: &str = "foundry-aware-ir-v1";
const RECOMMENDED_CONTRACTION_POLICY: &str = "hybrid_auto";

const DEFAULT_MODE_LANE_COUNT: usize = 4;
const DEFAULT_SLOT_COUNT: usize = 6;

const ALL_COMPONENTS: [ComponentKind; 15] = [
    ComponentKind::SourceVacuum,
    ComponentKind::SourceCoherent,
    ComponentKind::SourceSqueezed,
    ComponentKind::Phase,
    ComponentKind::Squeeze,
    ComponentKind::BeamSplitter,
    ComponentKind::Displace,
    ComponentKind::InjectFock,
    ComponentKind::InjectCat,
    ComponentKind::InjectGkp,
    ComponentKind::Loss,
    ComponentKind::ThermalLoss,
    ComponentKind::MeasureHomodyne,
    ComponentKind::MeasureHeterodyne,
    ComponentKind::ClassicalControl,
];

// ==============================
// Entry point
// ==============================
fn main() -> eframe::Result<()> {
    let options = eframe::NativeOptions::default();

    eframe::run_native(
        "SchroSIM GUI",
        options,
        Box::new(|_cc| Ok(Box::new(SchroSimApp::default()))),
    )
}

// ==============================
// Model types
// ==============================
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum EnvironmentBadge {
    Dev,
    Stage,
    Prod,
}

impl EnvironmentBadge {
    fn label(self) -> &'static str {
        match self {
            Self::Dev => "DEV",
            Self::Stage => "STAGE",
            Self::Prod => "PROD",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum UserRoleBadge {
    Viewer,
    Editor,
    Approver,
    Admin,
}

impl UserRoleBadge {
    fn label(self) -> &'static str {
        match self {
            Self::Viewer => "viewer",
            Self::Editor => "editor",
            Self::Approver => "approver",
            Self::Admin => "admin",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum RightInspectorTab {
    SelectionInspector,
    CircuitConfigInspector,
}

impl RightInspectorTab {
    fn label(self) -> &'static str {
        match self {
            Self::SelectionInspector => "SelectionInspector",
            Self::CircuitConfigInspector => "CircuitConfigInspector",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum BottomTab {
    ValidationConsole,
    RunOutputPanel,
    MetricsPanel,
    AuditTrailPanel,
}

impl BottomTab {
    fn label(self) -> &'static str {
        match self {
            Self::ValidationConsole => "ValidationConsole",
            Self::RunOutputPanel => "RunOutputPanel",
            Self::MetricsPanel => "MetricsPanel",
            Self::AuditTrailPanel => "AuditTrailPanel",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum PaletteFilter {
    All,
    Gaussian,
    NonGaussian,
    Channels,
    Measurement,
    Control,
}

impl PaletteFilter {
    fn label(self) -> &'static str {
        match self {
            Self::All => "All",
            Self::Gaussian => "Gaussian",
            Self::NonGaussian => "Non-Gaussian",
            Self::Channels => "Channels",
            Self::Measurement => "Measurement",
            Self::Control => "Control",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum PaletteSection {
    SourceAndStatePrep,
    GaussianOps,
    NonGaussianOps,
    Channels,
    Measurements,
    ClassicalControl,
}

impl PaletteSection {
    fn label(self) -> &'static str {
        match self {
            Self::SourceAndStatePrep => "SourceAndStatePrep",
            Self::GaussianOps => "GaussianOps",
            Self::NonGaussianOps => "NonGaussianOps",
            Self::Channels => "Channels",
            Self::Measurements => "Measurements",
            Self::ClassicalControl => "ClassicalControl",
        }
    }

    fn ordered() -> [Self; 6] {
        [
            Self::SourceAndStatePrep,
            Self::GaussianOps,
            Self::NonGaussianOps,
            Self::Channels,
            Self::Measurements,
            Self::ClassicalControl,
        ]
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
enum ComponentKind {
    SourceVacuum,
    SourceCoherent,
    SourceSqueezed,
    Phase,
    Squeeze,
    BeamSplitter,
    Displace,
    InjectFock,
    InjectCat,
    InjectGkp,
    Loss,
    ThermalLoss,
    MeasureHomodyne,
    MeasureHeterodyne,
    ClassicalControl,
}

impl ComponentKind {
    fn label(self) -> &'static str {
        match self {
            Self::SourceVacuum => "source_vacuum",
            Self::SourceCoherent => "source_coherent",
            Self::SourceSqueezed => "source_squeezed",
            Self::Phase => "phase",
            Self::Squeeze => "squeeze",
            Self::BeamSplitter => "beam_splitter",
            Self::Displace => "displace",
            Self::InjectFock => "inject_fock",
            Self::InjectCat => "inject_cat",
            Self::InjectGkp => "inject_gkp",
            Self::Loss => "loss",
            Self::ThermalLoss => "thermal_loss",
            Self::MeasureHomodyne => "measure_homodyne",
            Self::MeasureHeterodyne => "measure_heterodyne",
            Self::ClassicalControl => "if_then",
        }
    }

    fn symbol(self) -> &'static str {
        match self {
            Self::SourceVacuum => "|0⟩",
            Self::SourceCoherent => "α",
            Self::SourceSqueezed => "r",
            Self::Phase => "ϕ",
            Self::Squeeze => "S",
            Self::BeamSplitter => "⟂",
            Self::Displace => "D",
            Self::InjectFock => "|n⟩",
            Self::InjectCat => "cat",
            Self::InjectGkp => "gkp",
            Self::Loss => "η",
            Self::ThermalLoss => "n̄",
            Self::MeasureHomodyne => "x",
            Self::MeasureHeterodyne => "x,p",
            Self::ClassicalControl => "if",
        }
    }

    fn section(self) -> PaletteSection {
        match self {
            Self::SourceVacuum | Self::SourceCoherent | Self::SourceSqueezed => {
                PaletteSection::SourceAndStatePrep
            }
            Self::Phase | Self::Squeeze | Self::BeamSplitter | Self::Displace => {
                PaletteSection::GaussianOps
            }
            Self::InjectFock | Self::InjectCat | Self::InjectGkp => PaletteSection::NonGaussianOps,
            Self::Loss | Self::ThermalLoss => PaletteSection::Channels,
            Self::MeasureHomodyne | Self::MeasureHeterodyne => PaletteSection::Measurements,
            Self::ClassicalControl => PaletteSection::ClassicalControl,
        }
    }

    fn filter(self) -> PaletteFilter {
        match self {
            Self::SourceVacuum
            | Self::SourceCoherent
            | Self::SourceSqueezed
            | Self::Phase
            | Self::Squeeze
            | Self::BeamSplitter
            | Self::Displace => PaletteFilter::Gaussian,
            Self::InjectFock | Self::InjectCat | Self::InjectGkp => PaletteFilter::NonGaussian,
            Self::Loss | Self::ThermalLoss => PaletteFilter::Channels,
            Self::MeasureHomodyne | Self::MeasureHeterodyne => PaletteFilter::Measurement,
            Self::ClassicalControl => PaletteFilter::Control,
        }
    }

    fn default_params(self) -> (f32, f32) {
        match self {
            Self::Phase => (0.00, 0.00),
            Self::Squeeze => (0.80, 0.00),
            Self::BeamSplitter => (0.25, 0.00),
            Self::Displace => (0.35, 0.20),
            Self::Loss => (0.90, 0.00),
            Self::ThermalLoss => (0.85, 0.20),
            _ => (0.00, 0.00),
        }
    }

    fn primary_param_label(self) -> Option<&'static str> {
        match self {
            Self::Phase => Some("ϕ (angle)"),
            Self::Squeeze => Some("r (squeeze factor)"),
            Self::BeamSplitter => Some("θ (mixing)"),
            Self::Displace => Some("α"),
            Self::Loss => Some("η"),
            Self::ThermalLoss => Some("η"),
            _ => None,
        }
    }

    fn secondary_param_label(self) -> Option<&'static str> {
        match self {
            Self::Displace => Some("β"),
            Self::ThermalLoss => Some("n̄ (thermal photons)"),
            _ => None,
        }
    }

    fn primary_param_range(self) -> std::ops::RangeInclusive<f32> {
        match self {
            Self::Phase => -std::f32::consts::PI..=std::f32::consts::PI,
            Self::Squeeze => 0.0..=2.0,
            Self::BeamSplitter => 0.0..=1.0,
            Self::Displace => -2.0..=2.0,
            Self::Loss => 0.0..=1.0,
            Self::ThermalLoss => 0.0..=1.0,
            _ => 0.0..=1.0,
        }
    }

    fn secondary_param_range(self) -> std::ops::RangeInclusive<f32> {
        match self {
            Self::Displace => -2.0..=2.0,
            Self::ThermalLoss => 0.0..=5.0,
            _ => 0.0..=1.0,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
struct CircuitNode {
    id: u64,
    lane: usize,
    slot: usize,
    component: ComponentKind,
    param_a: f32,
    param_b: f32,
}

impl CircuitNode {
    fn summary(&self) -> String {
        match self.component {
            ComponentKind::Phase => format!("ϕ={:.2}", self.param_a),
            ComponentKind::Squeeze => format!("r={:.2}", self.param_a),
            ComponentKind::BeamSplitter => format!("θ={:.2}", self.param_a),
            ComponentKind::Displace => format!("α={:.2} β={:.2}", self.param_a, self.param_b),
            ComponentKind::Loss => format!("η={:.2}", self.param_a),
            ComponentKind::ThermalLoss => format!("η={:.2} n̄={:.2}", self.param_a, self.param_b),
            _ => "default".into(),
        }
    }

    fn constraint_hints(&self) -> Vec<String> {
        let mut hints = Vec::new();
        match self.component {
            ComponentKind::Squeeze if self.param_a > 1.5 => {
                hints.push("Squeeze factor r should be ≤ 1.50".into());
            }
            ComponentKind::Phase if self.param_a.abs() > std::f32::consts::PI => {
                hints.push("Phase angle is outside [-π, π]".into());
            }
            ComponentKind::BeamSplitter if !(0.0..=1.0).contains(&self.param_a) => {
                hints.push("Beam splitter θ should stay within [0, 1]".into());
            }
            ComponentKind::Loss if !(0.0..=1.0).contains(&self.param_a) => {
                hints.push("Loss η should stay within [0, 1]".into());
            }
            _ => {}
        }
        hints
    }
}

#[derive(Debug, Clone)]
struct NodeSnapshot {
    id: u64,
    component: ComponentKind,
    summary: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ValidationLevel {
    Info,
    Warning,
    Error,
}

impl ValidationLevel {
    fn label(self) -> &'static str {
        match self {
            Self::Info => "Info",
            Self::Warning => "Warning",
            Self::Error => "Error",
        }
    }

    fn color(self) -> egui::Color32 {
        match self {
            Self::Info => egui::Color32::from_rgb(75, 130, 255),
            Self::Warning => egui::Color32::from_rgb(215, 150, 20),
            Self::Error => egui::Color32::from_rgb(220, 60, 60),
        }
    }
}

#[derive(Debug, Clone)]
struct ValidationMessage {
    level: ValidationLevel,
    message: String,
    location: String,
}

// ==============================
// Simulation result (from CLI)
// ==============================
#[derive(Debug, Deserialize, Serialize, Clone, Default)]
struct SimulationProvenance {
    foundry_profile_hash: Option<String>,
    git_sha: Option<String>,
    backend_version: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, Clone)]
struct SimulationResult {
    input: String,
    backend: String,
    mean_photon_number: f64,
    loss_eta: Option<f64>,
    measurement_count: Option<u64>,
    status: String,
    provenance: SimulationProvenance,
}

#[derive(Debug, Deserialize)]
struct CliRunResponse {
    input: Option<String>,
    backend: Option<String>,
    mean_photon_number: Option<f64>,
    loss_eta: Option<f64>,
    measurement_count: Option<u64>,
    status: String,
    error: Option<String>,
    provenance: Option<SimulationProvenance>,
}

#[derive(Debug, Deserialize, Serialize, Clone)]
struct TraceFrame {
    frame_index: u64,
    gate_index: Option<u64>,
    gate_type: String,
    mean_photon_number: f64,
    measurement_count: u64,
}

#[derive(Debug, Deserialize)]
struct CliTraceResponse {
    status: String,
    error: Option<String>,
    backend: Option<String>,
    trace_frame_count: Option<u64>,
    playback_suggested_frame_ms: Option<u64>,
    frames: Option<Vec<TraceFrame>>,
}

#[derive(Debug, Serialize)]
struct CircuitExportPayload<'a> {
    schema_version: &'a str,
    backend: &'a str,
    seed: &'a str,
    cutoff: u32,
    foundry_profile: &'a str,
    nodes: &'a [CircuitNode],
}

// ==============================
// App state
// ==============================
struct SchroSimApp {
    // Global top bar
    workspace_switcher: String,
    project_selector: String,
    environment_badge: EnvironmentBadge,
    user_role_badge: UserRoleBadge,

    // Runtime controls
    selected_backend: String,
    json_path: String,
    seed_control: String,
    cutoff_control: u32,
    schema_version_control: String,
    foundry_profile_selector: String,

    // Left rail
    palette_search: String,
    palette_filter: PaletteFilter,

    // Center workspace
    mode_count: usize,
    slot_count: usize,
    nodes: Vec<CircuitNode>,
    next_node_id: u64,
    selected_node_id: Option<u64>,
    show_time_grid_overlay: bool,
    show_inter_mode_connector_view: bool,
    show_selection_overlay: bool,
    show_validation_annotations: bool,

    // Side/bottom views
    right_tab: RightInspectorTab,
    bottom_tab: BottomTab,
    validation_messages: Vec<ValidationMessage>,
    run_output_lines: Vec<String>,
    audit_trail_lines: Vec<String>,

    // CLI outputs
    result: Option<SimulationResult>,
    trace_frames: Vec<TraceFrame>,
    trace_backend: Option<String>,
    frame_interval_ms: u64,

    // Status
    status: String,
    is_running: bool,
    is_dirty: bool,
}

impl Default for SchroSimApp {
    fn default() -> Self {
        let seed_nodes = initial_circuit_nodes();
        let next_node_id = seed_nodes.iter().map(|node| node.id).max().unwrap_or(0) + 1;

        Self {
            workspace_switcher: "QuantumFoundry".into(),
            project_selector: "Boson Sampling".into(),
            environment_badge: EnvironmentBadge::Dev,
            user_role_badge: UserRoleBadge::Editor,

            selected_backend: RECOMMENDED_BACKEND.into(),
            json_path: "examples/foundry_loss_map.json".into(),
            seed_control: "123456789".into(),
            cutoff_control: 20,
            schema_version_control: "1".into(),
            foundry_profile_selector: "studio-default-v1".into(),

            palette_search: String::new(),
            palette_filter: PaletteFilter::All,

            mode_count: DEFAULT_MODE_LANE_COUNT,
            slot_count: DEFAULT_SLOT_COUNT,
            selected_node_id: Some(1),
            nodes: seed_nodes,
            next_node_id,
            show_time_grid_overlay: true,
            show_inter_mode_connector_view: true,
            show_selection_overlay: true,
            show_validation_annotations: true,

            right_tab: RightInspectorTab::SelectionInspector,
            bottom_tab: BottomTab::ValidationConsole,
            validation_messages: vec![
                ValidationMessage {
                    level: ValidationLevel::Warning,
                    message: "Squeeze factor r=0.80 is close to recommended maximum (1.50).".into(),
                    location: "Mode 0 > squeeze".into(),
                },
                ValidationMessage {
                    level: ValidationLevel::Info,
                    message: "Inter-mode connector latency estimated at 12.4 ns.".into(),
                    location: "Mode 0 ↔ Mode 2".into(),
                },
            ],
            run_output_lines: vec![
                "Run output panel is ready.".into(),
                "Use GlobalTopBar > RunActions to validate/compile/run/export.".into(),
            ],
            audit_trail_lines: vec!["Session started".into()],

            result: None,
            trace_frames: Vec::new(),
            trace_backend: None,
            frame_interval_ms: 120,

            status: "Ready".into(),
            is_running: false,
            is_dirty: false,
        }
    }
}

fn initial_circuit_nodes() -> Vec<CircuitNode> {
    vec![
        CircuitNode {
            id: 1,
            lane: 0,
            slot: 1,
            component: ComponentKind::Squeeze,
            param_a: 0.80,
            param_b: 0.00,
        },
        CircuitNode {
            id: 2,
            lane: 0,
            slot: 3,
            component: ComponentKind::BeamSplitter,
            param_a: 0.25,
            param_b: 0.00,
        },
        CircuitNode {
            id: 3,
            lane: 1,
            slot: 0,
            component: ComponentKind::Phase,
            param_a: 0.13,
            param_b: 0.00,
        },
        CircuitNode {
            id: 4,
            lane: 1,
            slot: 3,
            component: ComponentKind::Displace,
            param_a: 0.35,
            param_b: 0.20,
        },
        CircuitNode {
            id: 5,
            lane: 2,
            slot: 1,
            component: ComponentKind::BeamSplitter,
            param_a: 0.10,
            param_b: 0.00,
        },
        CircuitNode {
            id: 6,
            lane: 3,
            slot: 1,
            component: ComponentKind::Phase,
            param_a: -0.22,
            param_b: 0.00,
        },
    ]
}

// ==============================
// CLI runner
// ==============================
fn repo_root() -> PathBuf {
    let manifest_dir = Path::new(env!("CARGO_MANIFEST_DIR"));
    manifest_dir
        .join("../..")
        .canonicalize()
        .unwrap_or_else(|_| manifest_dir.join("../.."))
}

fn env_flag_is_set(key: &str) -> bool {
    match std::env::var(key) {
        Ok(value) => {
            matches!(
                value.trim().to_ascii_lowercase().as_str(),
                "1" | "true" | "yes" | "on"
            )
        }
        Err(_) => false,
    }
}

fn parse_cli_output(stdout: &str, stderr: &str) -> Result<SimulationResult, String> {
    let parsed: CliRunResponse = serde_json::from_str(stdout.trim()).map_err(|e| {
        format!(
            "Parse error: {}. stdout: {:?}. stderr: {:?}",
            e,
            stdout.trim(),
            stderr.trim()
        )
    })?;

    if parsed.status != "success" {
        return Err(parsed
            .error
            .unwrap_or_else(|| format!("CLI returned status '{}'", parsed.status)));
    }

    let input = parsed
        .input
        .ok_or_else(|| "Missing 'input' in CLI JSON response".to_string())?;
    let backend = parsed
        .backend
        .ok_or_else(|| "Missing 'backend' in CLI JSON response".to_string())?;
    let mean_photon_number = parsed
        .mean_photon_number
        .ok_or_else(|| "Missing 'mean_photon_number' in CLI JSON response".to_string())?;

    Ok(SimulationResult {
        input,
        backend,
        mean_photon_number,
        loss_eta: parsed.loss_eta,
        measurement_count: parsed.measurement_count,
        status: parsed.status,
        provenance: parsed.provenance.unwrap_or_default(),
    })
}

fn parse_cli_trace_output(stdout: &str, stderr: &str) -> Result<(String, u64, Vec<TraceFrame>), String> {
    let parsed: CliTraceResponse = serde_json::from_str(stdout.trim()).map_err(|e| {
        format!(
            "Parse error: {}. stdout: {:?}. stderr: {:?}",
            e,
            stdout.trim(),
            stderr.trim()
        )
    })?;

    if parsed.status != "success" {
        return Err(parsed
            .error
            .unwrap_or_else(|| format!("CLI returned status '{}'", parsed.status)));
    }

    let backend = parsed
        .backend
        .ok_or_else(|| "Missing 'backend' in CLI trace response".to_string())?;
    let frame_interval_ms = parsed.playback_suggested_frame_ms.unwrap_or(120);
    let frames = parsed
        .frames
        .ok_or_else(|| "Missing 'frames' in CLI trace response".to_string())?;
    if let Some(frame_count) = parsed.trace_frame_count {
        if frame_count as usize != frames.len() {
            return Err(format!(
                "Trace frame count mismatch: header={}, actual={}",
                frame_count,
                frames.len()
            ));
        }
    }

    Ok((backend, frame_interval_ms, frames))
}

fn run_cli(json_path: &str, backend: &str) -> Result<SimulationResult, String> {
    let mut command = Command::new("swift");
    command.current_dir(repo_root());
    command.args(["run", "schrosim-cli"]);

    if env_flag_is_set("SCHROSIM_WAIT_SWIFT_DEBUGGER") {
        command.arg("--wait-debugger");
    }

    let output = command
        .args(["run", json_path, "--backend", backend])
        .output()
        .map_err(|e| format!("Failed to launch schrosim-cli: {}", e))?;

    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);

    if output.status.success() {
        return parse_cli_output(&stdout, &stderr);
    }

    match parse_cli_output(&stdout, &stderr) {
        Ok(_) => Err(format!(
            "CLI exited with {} despite reporting success. stderr: {}",
            output.status,
            stderr.trim()
        )),
        Err(cli_err) => Err(format!(
            "CLI exited with {}. {}. stderr: {}",
            output.status,
            cli_err,
            stderr.trim()
        )),
    }
}

fn run_cli_trace(json_path: &str, backend: &str) -> Result<(String, u64, Vec<TraceFrame>), String> {
    let mut command = Command::new("swift");
    command.current_dir(repo_root());
    command.args(["run", "schrosim-cli"]);

    if env_flag_is_set("SCHROSIM_WAIT_SWIFT_DEBUGGER") {
        command.arg("--wait-debugger");
    }

    let output = command
        .args(["trace", json_path, "--backend", backend])
        .output()
        .map_err(|e| format!("Failed to launch schrosim-cli trace: {}", e))?;

    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);

    if output.status.success() {
        return parse_cli_trace_output(&stdout, &stderr);
    }

    match parse_cli_trace_output(&stdout, &stderr) {
        Ok(_) => Err(format!(
            "CLI trace exited with {} despite reporting success. stderr: {}",
            output.status,
            stderr.trim()
        )),
        Err(cli_err) => Err(format!(
            "CLI trace exited with {}. {}. stderr: {}",
            output.status,
            cli_err,
            stderr.trim()
        )),
    }
}

// ==============================
// GUI implementation helpers
// ==============================
impl SchroSimApp {
    fn component_disabled_reason(&self, component: ComponentKind) -> Option<&'static str> {
        if self.user_role_badge == UserRoleBadge::Viewer {
            return Some("disabled-by-policy: viewer role");
        }

        match self.selected_backend.as_str() {
            "gaussian" => {
                if matches!(
                    component,
                    ComponentKind::InjectFock
                        | ComponentKind::InjectCat
                        | ComponentKind::InjectGkp
                        | ComponentKind::ClassicalControl
                ) {
                    Some("disabled-by-backend: gaussian path")
                } else {
                    None
                }
            }
            "fock" => {
                if matches!(
                    component,
                    ComponentKind::ThermalLoss | ComponentKind::MeasureHeterodyne
                ) {
                    Some("disabled-by-backend: fock path")
                } else {
                    None
                }
            }
            _ => None,
        }
    }

    fn component_visible_in_palette(&self, component: ComponentKind) -> bool {
        if self.palette_filter != PaletteFilter::All && component.filter() != self.palette_filter {
            return false;
        }

        let search = self.palette_search.trim().to_ascii_lowercase();
        if search.is_empty() {
            return true;
        }

        component.label().contains(&search)
            || component.symbol().to_ascii_lowercase().contains(&search)
            || component.section().label().to_ascii_lowercase().contains(&search)
    }

    fn node_snapshot_at(&self, lane: usize, slot: usize) -> Option<NodeSnapshot> {
        self.nodes
            .iter()
            .find(|node| node.lane == lane && node.slot == slot)
            .map(|node| NodeSnapshot {
                id: node.id,
                component: node.component,
                summary: node.summary(),
            })
    }

    fn upsert_node(&mut self, lane: usize, slot: usize, component: ComponentKind) {
        if self.component_disabled_reason(component).is_some() {
            return;
        }

        if let Some(existing) = self
            .nodes
            .iter_mut()
            .find(|node| node.lane == lane && node.slot == slot)
        {
            existing.component = component;
            let (a, b) = component.default_params();
            existing.param_a = a;
            existing.param_b = b;
            self.selected_node_id = Some(existing.id);
            self.mark_dirty("Updated node via drag/drop");
            return;
        }

        let (param_a, param_b) = component.default_params();
        let node_id = self.next_node_id;
        self.next_node_id += 1;
        self.nodes.push(CircuitNode {
            id: node_id,
            lane,
            slot,
            component,
            param_a,
            param_b,
        });
        self.selected_node_id = Some(node_id);
        self.mark_dirty("Inserted node via drag/drop");
    }

    fn mark_dirty(&mut self, reason: &str) {
        self.is_dirty = true;
        self.status = format!("dirty: {}", reason);
        self.push_audit(format!("dirty -> {}", reason));
    }

    fn mark_clean(&mut self, reason: &str) {
        self.is_dirty = false;
        self.status = reason.to_string();
        self.push_audit(format!("clean -> {}", reason));
    }

    fn push_run_output(&mut self, line: impl Into<String>) {
        self.run_output_lines.push(line.into());
        if self.run_output_lines.len() > 250 {
            let excess = self.run_output_lines.len() - 250;
            self.run_output_lines.drain(0..excess);
        }
    }

    fn push_audit(&mut self, line: impl Into<String>) {
        self.audit_trail_lines.push(line.into());
        if self.audit_trail_lines.len() > 250 {
            let excess = self.audit_trail_lines.len() - 250;
            self.audit_trail_lines.drain(0..excess);
        }
    }

    fn validate_circuit(&mut self) {
        let mut issues = Vec::new();

        for node in &self.nodes {
            for hint in node.constraint_hints() {
                issues.push(ValidationMessage {
                    level: ValidationLevel::Warning,
                    message: hint,
                    location: format!("Mode {} > {}", node.lane, node.component.label()),
                });
            }
            if let Some(reason) = self.component_disabled_reason(node.component) {
                issues.push(ValidationMessage {
                    level: ValidationLevel::Error,
                    message: reason.into(),
                    location: format!("Mode {} > {}", node.lane, node.component.label()),
                });
            }
        }

        if issues.is_empty() {
            issues.push(ValidationMessage {
                level: ValidationLevel::Info,
                message: "No validation errors detected.".into(),
                location: "Circuit".into(),
            });
        }

        self.validation_messages = issues;
        self.bottom_tab = BottomTab::ValidationConsole;
        self.status = "Validation complete".into();
        self.push_audit("validate action");
    }

    fn compile_circuit(&mut self) {
        let gate_count = self.nodes.len();
        self.push_run_output(format!(
            "Compile: backend={} gates={} schema={} foundry_profile={}",
            self.selected_backend, gate_count, self.schema_version_control, self.foundry_profile_selector
        ));
        self.bottom_tab = BottomTab::RunOutputPanel;
        self.status = "Compile completed".into();
        self.push_audit("compile action");
    }

    fn run_circuit(&mut self) {
        self.is_running = true;
        self.status = "Running CLI...".into();

        match run_cli(&self.json_path, &self.selected_backend) {
            Ok(result) => {
                self.push_run_output(format!(
                    "Run: status=success backend={} mean_photon_number={:.4}",
                    result.backend, result.mean_photon_number
                ));
                self.result = Some(result);

                match run_cli_trace(&self.json_path, &self.selected_backend) {
                    Ok((backend, frame_ms, frames)) => {
                        self.trace_backend = Some(backend);
                        self.trace_frames = frames;
                        self.frame_interval_ms = frame_ms.max(16);
                        self.push_run_output(format!(
                            "Trace: loaded {} frames ({} ms/frame)",
                            self.trace_frames.len(),
                            self.frame_interval_ms
                        ));
                    }
                    Err(err) => {
                        self.trace_frames.clear();
                        self.trace_backend = None;
                        self.push_run_output(format!("Trace: {}", err));
                    }
                }

                self.status = "Run completed".into();
                self.bottom_tab = BottomTab::RunOutputPanel;
                self.push_audit("run action");
            }
            Err(err) => {
                self.result = None;
                self.status = err.clone();
                self.push_run_output(format!("Run failed: {}", err));
                self.bottom_tab = BottomTab::RunOutputPanel;
                self.push_audit("run action failed");
            }
        }

        self.is_running = false;
    }

    fn export_circuit_snapshot(&mut self) {
        let payload = CircuitExportPayload {
            schema_version: &self.schema_version_control,
            backend: &self.selected_backend,
            seed: &self.seed_control,
            cutoff: self.cutoff_control,
            foundry_profile: &self.foundry_profile_selector,
            nodes: &self.nodes,
        };

        let export_dir = repo_root().join("exports");
        let export_path = export_dir.join("circuit_layout_snapshot.json");

        let result = std::fs::create_dir_all(&export_dir)
            .and_then(|_| serde_json::to_string_pretty(&payload).map_err(std::io::Error::other))
            .and_then(|json| std::fs::write(&export_path, json));

        match result {
            Ok(_) => {
                self.mark_clean("Export completed");
                self.push_run_output(format!(
                    "Export: {}",
                    export_path.to_string_lossy()
                ));
            }
            Err(err) => {
                self.status = format!("Export failed: {}", err);
                self.push_run_output(self.status.clone());
            }
        }

        self.bottom_tab = BottomTab::RunOutputPanel;
        self.push_audit("export action");
    }

    fn draw_connectors(&self, ui: &egui::Ui, centers: &HashMap<u64, egui::Pos2>) {
        let painter = ui.painter();

        // Horizontal mode-lane connectors.
        for lane in 0..self.mode_count {
            let mut lane_nodes: Vec<&CircuitNode> =
                self.nodes.iter().filter(|node| node.lane == lane).collect();
            lane_nodes.sort_by_key(|node| node.slot);
            for window in lane_nodes.windows(2) {
                let first = window[0];
                let second = window[1];
                if let (Some(p1), Some(p2)) = (centers.get(&first.id), centers.get(&second.id)) {
                    painter.line_segment(
                        [*p1, *p2],
                        egui::Stroke::new(1.0, egui::Color32::from_gray(105)),
                    );
                }
            }
        }

        // Inter-mode connector lines for beam splitters.
        let beam_nodes: Vec<&CircuitNode> = self
            .nodes
            .iter()
            .filter(|node| node.component == ComponentKind::BeamSplitter)
            .collect();

        for node in beam_nodes {
            let target = self
                .nodes
                .iter()
                .filter(|candidate| {
                    candidate.id != node.id
                        && candidate.component == ComponentKind::BeamSplitter
                        && candidate.lane.abs_diff(node.lane) <= 2
                        && candidate.slot.abs_diff(node.slot) <= 1
                })
                .min_by_key(|candidate| node.lane.abs_diff(candidate.lane));

            if let Some(target) = target {
                if node.id < target.id {
                    if let (Some(p1), Some(p2)) = (centers.get(&node.id), centers.get(&target.id)) {
                        painter.line_segment(
                            [*p1, *p2],
                            egui::Stroke::new(1.3, egui::Color32::from_rgb(50, 115, 230)),
                        );
                    }
                }
            }
        }
    }

    fn draw_timeline_axis(&self, ui: &mut egui::Ui) {
        let timeline_height = 28.0;
        let (rect, _) = ui.allocate_exact_size(
            egui::vec2(ui.available_width().max(220.0), timeline_height),
            egui::Sense::hover(),
        );
        let painter = ui.painter_at(rect);
        let y = rect.center().y + 4.0;
        painter.line_segment(
            [egui::pos2(rect.left(), y), egui::pos2(rect.right(), y)],
            egui::Stroke::new(1.0, egui::Color32::from_gray(120)),
        );

        for tick in 0..=8 {
            let t = tick as f32 / 8.0;
            let x = egui::lerp(rect.left()..=rect.right(), t);
            painter.line_segment(
                [egui::pos2(x, y - 6.0), egui::pos2(x, y + 6.0)],
                egui::Stroke::new(1.0, egui::Color32::from_gray(120)),
            );
            let label = if tick < 4 {
                format!("{}", tick * 250)
            } else {
                format!("{:.2} µs", tick as f32 * 0.25)
            };
            painter.text(
                egui::pos2(x - 16.0, rect.top() + 1.0),
                egui::Align2::LEFT_TOP,
                label,
                egui::TextStyle::Small.resolve(ui.style()),
                egui::Color32::from_gray(110),
            );
        }
    }

    fn render_top_bar(&mut self, ui: &mut egui::Ui) {
        ui.horizontal(|ui| {
            ui.heading("SchroSIMApp");
            ui.separator();
            ui.label("StudioAppShell");
            ui.separator();
            ui.label(format!(
                "GlobalTopBar | compiler={} | contraction={}",
                RECOMMENDED_COMPILER, RECOMMENDED_CONTRACTION_POLICY
            ));
        });

        ui.add_space(4.0);
        ui.horizontal(|ui| {
            ui.vertical(|ui| {
                ui.small("WorkspaceSwitcher");
                egui::ComboBox::from_id_salt("workspace_switcher")
                    .selected_text(&self.workspace_switcher)
                    .show_ui(ui, |ui| {
                        ui.selectable_value(
                            &mut self.workspace_switcher,
                            "QuantumFoundry".into(),
                            "QuantumFoundry",
                        );
                        ui.selectable_value(
                            &mut self.workspace_switcher,
                            "DeviceLab".into(),
                            "DeviceLab",
                        );
                    });
            });

            ui.vertical(|ui| {
                ui.small("ProjectSelector");
                egui::ComboBox::from_id_salt("project_selector")
                    .selected_text(&self.project_selector)
                    .show_ui(ui, |ui| {
                        ui.selectable_value(
                            &mut self.project_selector,
                            "Boson Sampling".into(),
                            "Boson Sampling",
                        );
                        ui.selectable_value(
                            &mut self.project_selector,
                            "Quantum Error Correction".into(),
                            "Quantum Error Correction",
                        );
                    });
            });

            ui.vertical(|ui| {
                ui.small("EnvironmentBadge");
                egui::ComboBox::from_id_salt("environment_badge")
                    .selected_text(self.environment_badge.label())
                    .show_ui(ui, |ui| {
                        ui.selectable_value(
                            &mut self.environment_badge,
                            EnvironmentBadge::Dev,
                            "dev",
                        );
                        ui.selectable_value(
                            &mut self.environment_badge,
                            EnvironmentBadge::Stage,
                            "stage",
                        );
                        ui.selectable_value(
                            &mut self.environment_badge,
                            EnvironmentBadge::Prod,
                            "prod",
                        );
                    });
            });

            ui.vertical(|ui| {
                ui.small("UserRoleBadge");
                egui::ComboBox::from_id_salt("user_role_badge")
                    .selected_text(self.user_role_badge.label())
                    .show_ui(ui, |ui| {
                        ui.selectable_value(
                            &mut self.user_role_badge,
                            UserRoleBadge::Viewer,
                            "viewer",
                        );
                        ui.selectable_value(
                            &mut self.user_role_badge,
                            UserRoleBadge::Editor,
                            "editor",
                        );
                        ui.selectable_value(
                            &mut self.user_role_badge,
                            UserRoleBadge::Approver,
                            "approver",
                        );
                        ui.selectable_value(
                            &mut self.user_role_badge,
                            UserRoleBadge::Admin,
                            "admin",
                        );
                    });
            });

            ui.separator();
            ui.vertical(|ui| {
                ui.small("RunActions");
                ui.horizontal(|ui| {
                    if ui.button("Validate").clicked() {
                        self.validate_circuit();
                    }
                    if ui.button("Compile").clicked() {
                        self.compile_circuit();
                    }
                    if ui
                        .add_enabled(!self.is_running, egui::Button::new("Run"))
                        .clicked()
                    {
                        self.run_circuit();
                    }
                    if ui.button("Export").clicked() {
                        self.export_circuit_snapshot();
                    }
                });
            });

            ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                ui.group(|ui| {
                    ui.small("GlobalStatus");
                    let status_prefix = if self.is_dirty { "dirty" } else { "clean" };
                    ui.label(format!(
                        "{} | autosave:on | sync:{}",
                        status_prefix,
                        if self.is_dirty { "local" } else { "synced" }
                    ));
                });
            });
        });
    }

    fn render_left_rail(&mut self, ui: &mut egui::Ui) {
        ui.heading("LeftRail");
        ui.small("PaletteSearch");
        ui.text_edit_singleline(&mut self.palette_search);

        ui.add_space(4.0);
        ui.small("PaletteFilters");
        ui.horizontal_wrapped(|ui| {
            for filter in [
                PaletteFilter::All,
                PaletteFilter::Gaussian,
                PaletteFilter::NonGaussian,
                PaletteFilter::Channels,
                PaletteFilter::Measurement,
                PaletteFilter::Control,
            ] {
                let selected = self.palette_filter == filter;
                if ui.selectable_label(selected, filter.label()).clicked() {
                    self.palette_filter = filter;
                }
            }
        });

        ui.separator();
        let mut disabled_count = 0usize;

        egui::ScrollArea::vertical().show(ui, |ui| {
            for section in PaletteSection::ordered() {
                let section_components: Vec<ComponentKind> = ALL_COMPONENTS
                    .iter()
                    .copied()
                    .filter(|component| {
                        component.section() == section && self.component_visible_in_palette(*component)
                    })
                    .collect();

                if section_components.is_empty() {
                    continue;
                }

                egui::CollapsingHeader::new(section.label())
                    .default_open(true)
                    .show(ui, |ui| {
                        for component in section_components {
                            let reason = self.component_disabled_reason(component);
                            if reason.is_some() {
                                disabled_count += 1;
                            }

                            let chip_text =
                                format!("{:>4}  {}", component.symbol(), component.label());
                            let drag_id = egui::Id::new(("palette_dnd", component));

                            if let Some(reason) = reason {
                                ui.add_enabled_ui(false, |ui| {
                                    ui.add_sized(
                                        [ui.available_width(), 30.0],
                                        egui::Button::new(chip_text),
                                    );
                                });
                                ui.small(
                                    egui::RichText::new(reason)
                                        .color(egui::Color32::from_rgb(170, 90, 90)),
                                );
                            } else {
                                let response = ui.dnd_drag_source(drag_id, component, |ui| {
                                    let button = egui::Button::new(chip_text)
                                        .fill(egui::Color32::from_rgb(236, 244, 255))
                                        .stroke(egui::Stroke::new(
                                            1.0,
                                            egui::Color32::from_rgb(70, 130, 240),
                                        ));
                                    ui.add_sized([ui.available_width(), 30.0], button);
                                });
                                if response.response.drag_started() {
                                    self.status = format!("Dragging {}", component.label());
                                }
                            }

                            ui.add_space(4.0);
                        }
                    });
                ui.add_space(3.0);
            }
        });

        ui.separator();
        ui.group(|ui| {
            ui.small("PaletteCapabilitiesOverlay");
            if disabled_count == 0 {
                ui.label("All visible components are enabled.");
            } else {
                ui.label(format!(
                    "{} component(s) disabled by backend or policy.",
                    disabled_count
                ));
            }
            ui.label("Drag components from LeftRail to ModeCanvas.");
        });
    }

    fn render_mode_cell(
        &mut self,
        ui: &mut egui::Ui,
        lane: usize,
        slot: usize,
        cell_size: egui::Vec2,
    ) -> (egui::Rect, Option<u64>) {
        let snapshot = self.node_snapshot_at(lane, slot);
        let selected = snapshot
            .as_ref()
            .map(|node| Some(node.id) == self.selected_node_id)
            .unwrap_or(false);

        let frame = egui::Frame::new()
            .inner_margin(egui::Margin::same(6))
            .corner_radius(6)
            .fill(if snapshot.is_some() {
                egui::Color32::from_rgb(244, 247, 252)
            } else {
                egui::Color32::from_rgb(249, 251, 255)
            })
            .stroke(egui::Stroke::new(
                if selected { 2.0 } else { 1.0 },
                if selected {
                    egui::Color32::from_rgb(50, 120, 230)
                } else if snapshot.is_none() {
                    egui::Color32::from_rgb(105, 160, 245)
                } else {
                    egui::Color32::from_gray(150)
                },
            ));

        let (inner, payload) = ui.dnd_drop_zone::<ComponentKind, _>(frame, |ui| {
            ui.set_min_size(cell_size);

            if let Some(snapshot) = &snapshot {
                ui.horizontal(|ui| {
                    ui.strong(snapshot.component.symbol());
                    ui.label(snapshot.component.label());
                });
                ui.small(snapshot.summary.as_str());
            } else {
                ui.centered_and_justified(|ui| {
                    ui.label(
                        egui::RichText::new("DropTargets +")
                            .color(egui::Color32::from_rgb(70, 125, 235)),
                    );
                });
            }
        });

        if inner.response.clicked() {
            self.selected_node_id = snapshot.as_ref().map(|node| node.id);
        }

        if let Some(payload) = payload {
            self.upsert_node(lane, slot, *payload);
        }

        (inner.response.rect, snapshot.map(|node| node.id))
    }

    fn render_center_workspace(&mut self, ui: &mut egui::Ui) {
        ui.heading("CenterWorkspace");
        ui.small("TimelineHeader");
        self.draw_timeline_axis(ui);

        ui.horizontal(|ui| {
            ui.checkbox(&mut self.show_time_grid_overlay, "TimeGridOverlay");
            ui.checkbox(
                &mut self.show_inter_mode_connector_view,
                "InterModeConnectorView",
            );
            ui.checkbox(&mut self.show_selection_overlay, "SelectionOverlay");
            ui.checkbox(
                &mut self.show_validation_annotations,
                "ValidationAnnotations",
            );
        });

        ui.add_space(4.0);
        ui.horizontal_top(|ui| {
            ui.vertical(|ui| {
                ui.strong("ModeCanvas");
                let mut node_centers: HashMap<u64, egui::Pos2> = HashMap::new();
                let cell_size = egui::vec2(132.0, 58.0);

                for lane in 0..self.mode_count {
                    ui.horizontal(|ui| {
                        ui.vertical(|ui| {
                            ui.label(format!("ModeLaneView {}", lane));
                            ui.small("|0⟩");
                        });
                        ui.add_space(3.0);

                        for slot in 0..self.slot_count {
                            let (rect, node_id) = self.render_mode_cell(ui, lane, slot, cell_size);
                            if let Some(node_id) = node_id {
                                node_centers.insert(node_id, rect.center());
                            }
                        }
                    });
                    ui.add_space(6.0);
                }

                if self.show_inter_mode_connector_view {
                    self.draw_connectors(ui, &node_centers);
                }

                if ui.button("+ Add Mode").clicked() {
                    self.mode_count += 1;
                    self.mark_dirty("Added mode lane");
                }
            });

            ui.separator();
            ui.vertical(|ui| {
                ui.strong("MinimapView");
                let (rect, _) =
                    ui.allocate_exact_size(egui::vec2(150.0, 120.0), egui::Sense::hover());
                let painter = ui.painter_at(rect);
                painter.rect_stroke(
                    rect,
                    4,
                    egui::Stroke::new(1.0, egui::Color32::from_gray(140)),
                    egui::StrokeKind::Inside,
                );

                let lane_height = rect.height() / self.mode_count.max(1) as f32;
                let slot_width = rect.width() / self.slot_count.max(1) as f32;
                for lane in 0..self.mode_count {
                    for slot in 0..self.slot_count {
                        let cell_rect = egui::Rect::from_min_size(
                            egui::pos2(
                                rect.left() + slot as f32 * slot_width + 1.0,
                                rect.top() + lane as f32 * lane_height + 1.0,
                            ),
                            egui::vec2(slot_width - 2.0, lane_height - 2.0),
                        );
                        let has_node = self
                            .nodes
                            .iter()
                            .any(|node| node.lane == lane && node.slot == slot);
                        painter.rect_filled(
                            cell_rect,
                            1,
                            if has_node {
                                egui::Color32::from_rgb(145, 182, 245)
                            } else {
                                egui::Color32::from_gray(235)
                            },
                        );
                    }
                }
            });
        });
    }

    fn selected_node_mut(&mut self) -> Option<&mut CircuitNode> {
        let selected_id = self.selected_node_id?;
        self.nodes.iter_mut().find(|node| node.id == selected_id)
    }

    fn selected_node(&self) -> Option<&CircuitNode> {
        let selected_id = self.selected_node_id?;
        self.nodes.iter().find(|node| node.id == selected_id)
    }

    fn render_selection_inspector(&mut self, ui: &mut egui::Ui) {
        ui.strong("SelectionInspector");
        ui.separator();
        ui.label("GateParameterForm");

        let mut changed = false;
        if let Some(node) = self.selected_node_mut() {
            ui.label(format!("Type: {}", node.component.label()));
            ui.label(format!("Mode: {}", node.lane));
            ui.label(format!("Slot: {}", node.slot));

            if let Some(label) = node.component.primary_param_label() {
                changed |= ui
                    .add(
                        egui::Slider::new(&mut node.param_a, node.component.primary_param_range())
                            .text(label),
                    )
                    .changed();
            }

            if let Some(label) = node.component.secondary_param_label() {
                changed |= ui
                    .add(
                        egui::Slider::new(
                            &mut node.param_b,
                            node.component.secondary_param_range(),
                        )
                        .text(label),
                    )
                    .changed();
            }
        } else {
            ui.label("No selection. Drop a gate or click an existing node.");
        }

        if changed {
            self.mark_dirty("Updated gate parameters");
            self.validate_circuit();
        }

        ui.separator();
        ui.label("ConstraintHints");
        if let Some(node) = self.selected_node() {
            let hints = node.constraint_hints();
            if hints.is_empty() {
                ui.label("No active constraint warnings.");
            } else {
                for hint in hints {
                    ui.label(
                        egui::RichText::new(format!("⚠ {}", hint))
                            .color(egui::Color32::from_rgb(200, 130, 10)),
                    );
                }
            }
        } else {
            ui.label("No node selected.");
        }

        ui.separator();
        ui.label("PolicyStatusChip");
        if let Some(node) = self.selected_node() {
            if let Some(reason) = self.component_disabled_reason(node.component) {
                ui.colored_label(egui::Color32::from_rgb(210, 70, 70), reason);
            } else {
                ui.colored_label(egui::Color32::from_rgb(40, 140, 70), "Compliant");
            }
        } else {
            ui.label("No policy context.");
        }
    }

    fn render_circuit_config_inspector(&mut self, ui: &mut egui::Ui) {
        ui.strong("CircuitConfigInspector");
        ui.separator();

        let mut changed = false;

        ui.label("BackendSelector");
        let before_backend = self.selected_backend.clone();
        egui::ComboBox::from_id_salt("right_backend_selector")
            .selected_text(match self.selected_backend.as_str() {
                "gaussian" => "Gaussian",
                "fock" => "Fock",
                _ => "Hybrid",
            })
            .show_ui(ui, |ui| {
                ui.selectable_value(&mut self.selected_backend, "gaussian".into(), "Gaussian");
                ui.selectable_value(&mut self.selected_backend, "fock".into(), "Fock");
                ui.selectable_value(&mut self.selected_backend, "hybrid".into(), "Hybrid");
            });
        if self.selected_backend != before_backend {
            changed = true;
        }

        ui.label("SeedControl");
        changed |= ui.text_edit_singleline(&mut self.seed_control).changed();

        ui.label("CutoffControl");
        changed |= ui
            .add(egui::DragValue::new(&mut self.cutoff_control).range(1..=128))
            .changed();

        ui.label("SchemaVersionControl");
        changed |= ui
            .text_edit_singleline(&mut self.schema_version_control)
            .changed();

        ui.label("FoundryProfileSelector");
        let before_profile = self.foundry_profile_selector.clone();
        egui::ComboBox::from_id_salt("right_foundry_selector")
            .selected_text(&self.foundry_profile_selector)
            .show_ui(ui, |ui| {
                ui.selectable_value(
                    &mut self.foundry_profile_selector,
                    "studio-default-v1".into(),
                    "studio-default-v1",
                );
                ui.selectable_value(
                    &mut self.foundry_profile_selector,
                    "studio-default-v2".into(),
                    "studio-default-v2",
                );
                ui.selectable_value(
                    &mut self.foundry_profile_selector,
                    "experimental-lab-v1".into(),
                    "experimental-lab-v1",
                );
            });
        if self.foundry_profile_selector != before_profile {
            changed = true;
        }

        ui.separator();
        ui.label("Circuit JSON path");
        changed |= ui.text_edit_singleline(&mut self.json_path).changed();

        if changed {
            self.mark_dirty("Updated circuit config");
        }
    }

    fn render_provenance_inspector(&self, ui: &mut egui::Ui) {
        ui.strong("ProvenanceInspector");
        ui.separator();

        let foundry_hash = self
            .result
            .as_ref()
            .and_then(|result| result.provenance.foundry_profile_hash.as_deref())
            .unwrap_or("n/a");
        let git_sha = self
            .result
            .as_ref()
            .and_then(|result| result.provenance.git_sha.as_deref())
            .unwrap_or("n/a");
        let backend_version = self
            .result
            .as_ref()
            .and_then(|result| result.provenance.backend_version.as_deref())
            .unwrap_or("n/a");
        let signature = if self
            .result
            .as_ref()
            .and_then(|result| result.provenance.foundry_profile_hash.as_ref())
            .is_some()
        {
            "Verified"
        } else {
            "Pending"
        };

        ui.horizontal(|ui| {
            ui.label("FoundryHash");
            ui.monospace(foundry_hash);
        });
        ui.horizontal(|ui| {
            ui.label("GitSHA");
            ui.monospace(git_sha);
        });
        ui.horizontal(|ui| {
            ui.label("BackendVersion");
            ui.monospace(backend_version);
        });
        ui.horizontal(|ui| {
            ui.label("SignatureStatus");
            ui.monospace(signature);
        });
    }

    fn render_right_inspector(&mut self, ui: &mut egui::Ui) {
        ui.heading("RightInspector");
        ui.horizontal(|ui| {
            for tab in [
                RightInspectorTab::SelectionInspector,
                RightInspectorTab::CircuitConfigInspector,
            ] {
                if ui
                    .selectable_label(self.right_tab == tab, tab.label())
                    .clicked()
                {
                    self.right_tab = tab;
                }
            }
        });

        ui.separator();
        match self.right_tab {
            RightInspectorTab::SelectionInspector => self.render_selection_inspector(ui),
            RightInspectorTab::CircuitConfigInspector => self.render_circuit_config_inspector(ui),
        }

        ui.add_space(8.0);
        ui.separator();
        self.render_provenance_inspector(ui);
    }

    fn render_validation_console(&self, ui: &mut egui::Ui) {
        ui.strong("ValidationConsole");
        ui.separator();
        for message in &self.validation_messages {
            ui.horizontal(|ui| {
                ui.label(
                    egui::RichText::new(message.level.label()).color(message.level.color()),
                );
                ui.label(&message.message);
                ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                    ui.small(&message.location);
                });
            });
        }
    }

    fn render_run_output_panel(&self, ui: &mut egui::Ui) {
        ui.strong("RunOutputPanel");
        ui.separator();
        ui.label(format!("Status: {}", self.status));
        if let Some(result) = &self.result {
            ui.label(format!(
                "backend={} mean_photon_number={:.4} measurements={}",
                result.backend,
                result.mean_photon_number,
                result.measurement_count.unwrap_or(0)
            ));
        }
        if let Some(backend) = &self.trace_backend {
            ui.label(format!(
                "trace backend={} frames={} frame_interval_ms={}",
                backend,
                self.trace_frames.len(),
                self.frame_interval_ms
            ));
        }
        ui.separator();
        egui::ScrollArea::vertical().show(ui, |ui| {
            for line in &self.run_output_lines {
                ui.monospace(line);
            }
        });
    }

    fn render_metrics_panel(&self, ui: &mut egui::Ui) {
        ui.strong("MetricsPanel");
        ui.separator();

        let gate_count = self.nodes.len();
        let gaussian_gate_count = self
            .nodes
            .iter()
            .filter(|node| node.component.filter() == PaletteFilter::Gaussian)
            .count();
        let non_gaussian_gate_count = self
            .nodes
            .iter()
            .filter(|node| node.component.filter() == PaletteFilter::NonGaussian)
            .count();

        let depth = self
            .nodes
            .iter()
            .map(|node| node.slot)
            .max()
            .map(|slot| slot + 1)
            .unwrap_or(0);

        ui.horizontal_wrapped(|ui| {
            ui.group(|ui| {
                ui.small("Gate Count");
                ui.heading(gate_count.to_string());
                ui.label(format!(
                    "Gaussian: {}  Non-Gaussian: {}",
                    gaussian_gate_count, non_gaussian_gate_count
                ));
            });
            ui.group(|ui| {
                ui.small("Depth");
                ui.heading(depth.to_string());
                ui.label(format!("{} slots", self.slot_count));
            });
            ui.group(|ui| {
                ui.small("Modes");
                ui.heading(self.mode_count.to_string());
                ui.label("Active");
            });
            ui.group(|ui| {
                ui.small("Est. Runtime");
                let estimate = 0.25 + (gate_count as f32 * 0.08);
                ui.heading(format!("{estimate:.2} s"));
                ui.label(format!("{} backend", self.selected_backend));
            });
        });
    }

    fn render_audit_trail_panel(&self, ui: &mut egui::Ui) {
        ui.strong("AuditTrailPanel");
        ui.separator();
        egui::ScrollArea::vertical().show(ui, |ui| {
            for line in self.audit_trail_lines.iter().rev() {
                ui.monospace(line);
            }
        });
    }

    fn render_bottom_panel(&mut self, ui: &mut egui::Ui) {
        ui.horizontal(|ui| {
            for tab in [
                BottomTab::ValidationConsole,
                BottomTab::RunOutputPanel,
                BottomTab::MetricsPanel,
                BottomTab::AuditTrailPanel,
            ] {
                if ui
                    .selectable_label(self.bottom_tab == tab, tab.label())
                    .clicked()
                {
                    self.bottom_tab = tab;
                }
            }

            ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                if ui.button("Clear").clicked() {
                    self.run_output_lines.clear();
                    self.push_audit("cleared run output");
                }
            });
        });
        ui.separator();

        match self.bottom_tab {
            BottomTab::ValidationConsole => self.render_validation_console(ui),
            BottomTab::RunOutputPanel => self.render_run_output_panel(ui),
            BottomTab::MetricsPanel => self.render_metrics_panel(ui),
            BottomTab::AuditTrailPanel => self.render_audit_trail_panel(ui),
        }
    }
}

// ==============================
// GUI implementation
// ==============================
impl eframe::App for SchroSimApp {
    fn update(&mut self, ctx: &egui::Context, _frame: &mut eframe::Frame) {
        egui::TopBottomPanel::top("studio_top_bar")
            .resizable(false)
            .show(ctx, |ui| {
                self.render_top_bar(ui);
            });

        egui::TopBottomPanel::bottom("studio_bottom_panel")
            .resizable(true)
            .default_height(230.0)
            .show(ctx, |ui| {
                ui.heading("BottomPanel");
                self.render_bottom_panel(ui);
            });

        egui::CentralPanel::default().show(ctx, |ui| {
            let available_height = ui.available_height();
            let left_width = 280.0;
            let right_width = 320.0;
            let center_width = (ui.available_width() - left_width - right_width - 20.0).max(420.0);

            ui.horizontal(|ui| {
                ui.allocate_ui_with_layout(
                    egui::vec2(left_width, available_height),
                    egui::Layout::top_down(egui::Align::LEFT),
                    |ui| self.render_left_rail(ui),
                );

                ui.separator();

                ui.allocate_ui_with_layout(
                    egui::vec2(center_width, available_height),
                    egui::Layout::top_down(egui::Align::LEFT),
                    |ui| self.render_center_workspace(ui),
                );

                ui.separator();

                ui.allocate_ui_with_layout(
                    egui::vec2(right_width, available_height),
                    egui::Layout::top_down(egui::Align::LEFT),
                    |ui| self.render_right_inspector(ui),
                );
            });
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_cli_output_accepts_success_payload() {
        let payload = r#"{
            "input":"examples/foundry_loss_map.json",
            "backend":"gaussian",
            "mean_photon_number":0.91,
            "loss_eta":0.9,
            "status":"success"
        }"#;

        let parsed = parse_cli_output(payload, "").expect("Expected valid payload");
        assert_eq!(parsed.backend, "gaussian");
        assert_eq!(parsed.status, "success");
    }

    #[test]
    fn parse_cli_output_returns_cli_error_message() {
        let payload = r#"{
            "status":"error",
            "error":"Unsupported backend 'x'"
        }"#;

        let err = parse_cli_output(payload, "").expect_err("Expected error payload");
        assert!(err.contains("Unsupported backend 'x'"));
    }

    #[test]
    fn parse_cli_output_parses_provenance_when_available() {
        let payload = r#"{
            "input":"examples/foundry_loss_map.json",
            "backend":"gaussian",
            "mean_photon_number":0.91,
            "status":"success",
            "provenance":{
                "foundry_profile_hash":"abc123",
                "git_sha":"deadbeef",
                "backend_version":"1.0.0"
            }
        }"#;

        let parsed = parse_cli_output(payload, "").expect("Expected valid payload");
        assert_eq!(
            parsed.provenance.foundry_profile_hash.as_deref(),
            Some("abc123")
        );
        assert_eq!(parsed.provenance.git_sha.as_deref(), Some("deadbeef"));
        assert_eq!(parsed.provenance.backend_version.as_deref(), Some("1.0.0"));
    }

    #[test]
    fn parse_cli_trace_output_accepts_success_payload() {
        let payload = r#"{
            "status":"success",
            "backend":"gaussian",
            "trace_frame_count":2,
            "playback_suggested_frame_ms":100,
            "frames":[
                {"frame_index":0,"gate_index":null,"gate_type":"initial","mean_photon_number":0.0,"measurement_count":0},
                {"frame_index":1,"gate_index":0,"gate_type":"squeeze","mean_photon_number":0.1,"measurement_count":0}
            ]
        }"#;

        let (backend, frame_ms, frames) =
            parse_cli_trace_output(payload, "").expect("Expected valid trace payload");
        assert_eq!(backend, "gaussian");
        assert_eq!(frame_ms, 100);
        assert_eq!(frames.len(), 2);
    }

    #[test]
    fn parse_cli_trace_output_returns_cli_error_message() {
        let payload = r#"{
            "status":"error",
            "error":"Trace failed"
        }"#;

        let err = parse_cli_trace_output(payload, "").expect_err("Expected trace error payload");
        assert!(err.contains("Trace failed"));
    }
}
