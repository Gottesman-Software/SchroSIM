import SwiftUI

// Views for the photonic component layer: palette group, canvas blocks, inspectors, click results.

extension PhotonicComponentKind {
    var tint: Color {
        switch self {
        case .ringSource: return .pink
        case .directionalCoupler: return .teal
        case .mzi: return .indigo
        case .phaseShifter: return .orange
        case .waveguide: return .gray
        case .braggFilter: return .brown
        case .amziDemux: return .purple
        case .snspd: return .green
        }
    }
}

extension PhotonicComponent {
    /// One-line parameter summary shown on the canvas block.
    func canvasSummary(process: PhotonicProcess) -> String {
        func f(_ v: Double, _ d: Int = 2) -> String { String(format: "%.\(d)f", v) }
        switch kind {
        case .ringSource:
            return "r \(f(PhotonicPhysics.ringSqueezing(self, process: process))) | esc \(f(value("escape_efficiency")))"
        case .directionalCoupler:
            let th = process.dcTheta(gapUm: value("gap_um"), lengthUm: value("coupling_length_um"))
            return "gap \(f(value("gap_um"))) um | \(f(100 * pow(sin(th), 2), 1))% x"
        case .mzi:
            return "theta \(f(value("theta_rad"))) | phi \(f(value("phi_rad")))"
        case .phaseShifter:
            return "phase \(f(value("phase_rad"))) rad"
        case .waveguide:
            return "\(f(value("length_um"), 0)) um"
        case .braggFilter:
            return "IL \(f(value("il_dB"))) dB"
        case .amziDemux:
            return "xt \(f(PhotonicPhysics.amziRouting(self, process: process).crosstalkDB, 1)) dB"
        case .snspd:
            return "eta \(f(value("efficiency"), 3))"
        }
    }
}

// MARK: - Palette

struct PhotonicPaletteSection: View {
    @EnvironmentObject private var store: StudioStore
    let onHover: (String?) -> Void
    private var palette: ThemePalette { .resolve(store.theme) }

    var body: some View {
        let kinds = store.photonicPalette
        if !kinds.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text("Photonic Components")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.secondary)
                    Spacer()
                    Text("\(kinds.count)")
                        .font(.caption2.monospacedDigit())
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(Capsule().fill(palette.inputBackground))
                }
                LazyVGrid(
                    columns: [GridItem(.adaptive(minimum: 44, maximum: 44), spacing: 8)],
                    alignment: .leading,
                    spacing: 8
                ) {
                    ForEach(kinds) { kind in
                        PhotonicPaletteCell(kind: kind, disabledReason: store.photonicDisabledReason(for: kind), theme: store.theme)
                            .onHover { hovering in
                                onHover(hovering ? "\(kind.displayName): \(kind.summary)" : nil)
                            }
                    }
                }
            }
            .padding(8)
            .background(
                RoundedRectangle(cornerRadius: 10)
                    .fill(palette.subpanel)
                    .overlay(RoundedRectangle(cornerRadius: 10).stroke(palette.border, lineWidth: 1))
            )
        }
    }
}

private struct PhotonicPaletteCell: View {
    let kind: PhotonicComponentKind
    let disabledReason: String?
    let theme: AppTheme
    private var palette: ThemePalette { .resolve(theme) }

    var body: some View {
        let content = VStack(spacing: 4) {
            Image(systemName: kind.systemIcon)
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(kind.tint)
            Text(kind.symbol)
                .font(.system(size: 10, weight: .semibold, design: .monospaced))
                .lineLimit(1)
                .minimumScaleFactor(0.7)
        }
        .frame(width: 44, height: 44)
        .background(
            RoundedRectangle(cornerRadius: 10)
                .fill(palette.inputBackground)
                .overlay(
                    RoundedRectangle(cornerRadius: 10)
                        .stroke(
                            disabledReason == nil ? kind.tint.opacity(0.6) : Color.gray.opacity(0.35),
                            style: StrokeStyle(lineWidth: 1, dash: disabledReason == nil ? [5, 3] : [])
                        )
                )
        )
        .opacity(disabledReason == nil ? 1.0 : 0.45)
        .help(disabledReason ?? "\(kind.displayName): \(kind.summary). Covers \(kind.defaultSpan) lane(s).")

        if disabledReason == nil {
            content.draggable(kind.dragPayload)
        } else {
            content
        }
    }
}

// MARK: - Canvas blocks

struct PhotonicComponentBlocksOverlay: View {
    @EnvironmentObject private var store: StudioStore
    let laneLabelWidth: CGFloat
    let slotWidth: CGFloat
    let slotHeight: CGFloat
    let rowSpacing: CGFloat
    let columnSpacing: CGFloat
    let leadingInset: CGFloat
    let topInset: CGFloat

    var body: some View {
        ZStack(alignment: .topLeading) {
            ForEach(store.photonic.components) { component in
                PhotonicComponentBlock(component: component, slotWidth: slotWidth, height: height(component.span))
                    .offset(x: x(component.slot), y: y(component.mode))
            }
        }
    }

    private func x(_ slot: Int) -> CGFloat {
        leadingInset + laneLabelWidth + columnSpacing + CGFloat(slot) * (slotWidth + columnSpacing)
    }

    private func y(_ mode: Int) -> CGFloat {
        topInset + CGFloat(mode) * (slotHeight + rowSpacing)
    }

    private func height(_ span: Int) -> CGFloat {
        CGFloat(span) * slotHeight + CGFloat(max(span - 1, 0)) * rowSpacing
    }
}

private struct PhotonicComponentBlock: View {
    @EnvironmentObject private var store: StudioStore
    let component: PhotonicComponent
    let slotWidth: CGFloat
    let height: CGFloat
    private var palette: ThemePalette { .resolve(store.theme) }

    private var isSelected: Bool {
        store.showSelection && store.selectedComponentID == component.id
    }

    private var validationColor: Color? {
        guard store.showValidation else { return nil }
        switch store.validationSeverity(for: component) {
        case .error: return .red
        case .warning: return .orange
        default: return nil
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack(spacing: 6) {
                Image(systemName: component.kind.systemIcon)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(component.kind.tint)
                Text(component.kind.displayName)
                    .font(.caption.weight(.semibold))
                    .lineLimit(1)
                Spacer(minLength: 0)
                if let validationColor {
                    Image(systemName: "exclamationmark.circle.fill")
                        .font(.caption2)
                        .foregroundStyle(validationColor)
                }
            }
            Text(component.label)
                .font(.caption2.monospaced())
                .foregroundStyle(.secondary)
                .lineLimit(1)
                .truncationMode(.middle)
            Text(component.canvasSummary(process: store.photonic.process))
                .font(.caption2.monospacedDigit())
                .foregroundStyle(.secondary)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
        }
        .padding(7)
        .frame(width: slotWidth, height: height, alignment: .topLeading)
        .background(
            RoundedRectangle(cornerRadius: 8)
                .fill(palette.inputBackground)
                .overlay(
                    RoundedRectangle(cornerRadius: 8)
                        .fill(component.kind.tint.opacity(0.12))
                )
                .overlay(
                    RoundedRectangle(cornerRadius: 8)
                        .stroke(
                            isSelected ? Color.accentColor : (validationColor ?? component.kind.tint.opacity(0.7)),
                            lineWidth: isSelected || validationColor != nil ? 2 : 1
                        )
                )
        )
        .contentShape(RoundedRectangle(cornerRadius: 8))
        .onTapGesture {
            store.selectComponent(component)
        }
        .draggable(StudioStore.moveDragPrefix + component.id.uuidString) {
            Label(component.label, systemImage: component.kind.systemIcon)
                .padding(6)
                .background(RoundedRectangle(cornerRadius: 6).fill(component.kind.tint.opacity(0.3)))
        }
        .help("\(component.kind.displayName) \(component.label): drag to move, click to edit")
    }
}

// MARK: - Inspectors

struct PhotonicComponentInspectorView: View {
    @EnvironmentObject private var store: StudioStore
    let component: PhotonicComponent

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                Image(systemName: component.kind.systemIcon)
                    .foregroundStyle(component.kind.tint)
                Text(component.kind.displayName)
                    .font(.subheadline.weight(.semibold))
            }
            Text(component.kind.summary)
                .font(.caption2)
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)

            VStack(alignment: .leading, spacing: 4) {
                Text("Label")
                    .font(.caption)
                TextField(
                    "Label",
                    text: Binding(
                        get: { store.selectedComponent?.label ?? component.label },
                        set: { store.updateComponentLabel(component.id, label: $0) }
                    )
                )
                .textFieldStyle(.roundedBorder)
                .font(.caption.monospaced())
            }

            KeyValueRow(
                title: "Lanes",
                value: component.span == 1 ? "\(component.mode)" : "\(component.mode)...\(component.mode + component.span - 1)"
            )
            KeyValueRow(title: "Slot", value: "\(component.slot)")
            if component.kind.allowedSpans.count > 1 {
                Stepper(
                    "Covers \(component.span) lane(s)",
                    value: Binding(
                        get: { store.selectedComponent?.span ?? component.span },
                        set: { store.updateComponentSpan(component.id, span: $0) }
                    ),
                    in: component.kind.allowedSpans
                )
                .font(.caption)
            }

            Text("Parameters")
                .font(.subheadline.weight(.semibold))
                .padding(.top, 4)
            ForEach(component.kind.parameterSpecs) { spec in
                NumericParameterEditor(
                    title: spec.netlist.isEmpty && !component.sourceInstances.isEmpty ? "\(spec.title) (derived)" : spec.title,
                    value: Binding(
                        get: { store.selectedComponent?.value(spec.key) ?? spec.defaultValue },
                        set: { store.updateComponentParam(component.id, key: spec.key, value: $0) }
                    ),
                    suggestedRange: spec.range
                )
                .help(spec.help)
            }

            Text("Derived")
                .font(.subheadline.weight(.semibold))
                .padding(.top, 4)
            ForEach(PhotonicPhysics.derivedValues(component, process: store.photonic.process)) { item in
                KeyValueRow(title: item.label, value: item.value)
            }

            if !component.sourceInstances.isEmpty {
                Text("Netlist instances")
                    .font(.subheadline.weight(.semibold))
                    .padding(.top, 4)
                Text(component.sourceInstances.joined(separator: ", "))
                    .font(.caption2.monospaced())
                    .foregroundStyle(.secondary)
                    .textSelection(.enabled)
                    .fixedSize(horizontal: false, vertical: true)
            }

            VStack(alignment: .leading, spacing: 4) {
                Text("Validation")
                    .font(.subheadline.weight(.semibold))
                let scoped = store.issues(for: component)
                if scoped.isEmpty {
                    Text("No active warnings")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                } else {
                    ForEach(scoped) { issue in
                        Text("\(issue.severity.rawValue): \(issue.message)")
                            .font(.caption)
                            .foregroundStyle(issue.severity == .error ? Color.red : Color.orange)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            .padding(.top, 4)

            Button("Delete Component", role: .destructive) {
                store.selectComponent(component)
                store.deleteSelection()
            }
            .buttonStyle(.bordered)
        }
    }
}

struct PhotonicProcessInspectorView: View {
    @EnvironmentObject private var store: StudioStore

    private func binding(_ keyPath: WritableKeyPath<PhotonicProcess, Double>) -> Binding<Double> {
        Binding(
            get: { store.photonic.process[keyPath: keyPath] },
            set: { value in
                guard value.isFinite else { return }
                store.updatePhotonicProcess { $0[keyPath: keyPath] = value }
            }
        )
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Photonic Process")
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)

            if let name = store.photonic.netlistName ?? store.photonic.netlistPath.map({ URL(fileURLWithPath: $0).lastPathComponent }) {
                KeyValueRow(title: "Netlist", value: name)
            }
            HStack(spacing: 8) {
                Button("Import Netlist") { store.importNetlistAction() }
                    .buttonStyle(.bordered)
                Button("Export Netlist") { store.exportNetlistAction() }
                    .buttonStyle(.bordered)
                    .disabled(!store.canExportNetlist)
            }

            NumericParameterEditor(title: "Pump energy at fibre [nJ]", value: binding(\.pumpEnergyAtFibreNJ), suggestedRange: 0...10)
            NumericParameterEditor(title: "Propagation loss [dB/cm]", value: binding(\.propagationLossDBPerCm), suggestedRange: 0...3)
            NumericParameterEditor(title: "Group index", value: binding(\.groupIndex), suggestedRange: 1...5)
            NumericParameterEditor(title: "Coupler kappa0 [1/um]", value: binding(\.dcKappa0PerUm), suggestedRange: 0...0.5)
            NumericParameterEditor(title: "Coupler gap decay [um]", value: binding(\.dcGapDecayUm), suggestedRange: 0.01...1)
            NumericParameterEditor(title: "Heater P_pi [mW]", value: binding(\.heaterPPiMW), suggestedRange: 1...200)
            NumericParameterEditor(title: "MZI extinction spec [dB]", value: binding(\.mziExtinctionMinDB), suggestedRange: 10...80)
            NumericParameterEditor(title: "Max squeezing r", value: binding(\.maxSqueezingR), suggestedRange: 0...3)
            Toggle(
                "Lossless reference (detector efficiency still applies)",
                isOn: Binding(
                    get: { store.photonic.process.lossless },
                    set: { value in store.updatePhotonicProcess { $0.lossless = value } }
                )
            )
            .font(.caption)
            .toggleStyle(.checkbox)
        }
    }
}

struct PhotonicClickStatisticsView: View {
    @EnvironmentObject private var store: StudioStore
    private var palette: ThemePalette { .resolve(store.theme) }

    var body: some View {
        if let stats = store.clickStatistics {
            VStack(alignment: .leading, spacing: 6) {
                Text("Detector Clicks (\(stats.detectorLabels.count) SNSPDs)")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                KeyValueRow(title: "P(no click)", value: String(format: "%.5f", stats.noClickProbability))
                KeyValueRow(title: "Mean clicks", value: String(format: "%.4f", stats.meanClicks))
                KeyValueRow(title: "Sum of probabilities", value: String(format: "%.6f", stats.totalProbability))

                let maxP = max(stats.clickCountDistribution.max() ?? 1, 1e-12)
                VStack(alignment: .leading, spacing: 2) {
                    ForEach(Array(stats.clickCountDistribution.enumerated()), id: \.offset) { item in
                        HStack(spacing: 6) {
                            Text("\(item.offset)")
                                .font(.caption2.monospacedDigit())
                                .frame(width: 18, alignment: .trailing)
                            GeometryReader { proxy in
                                RoundedRectangle(cornerRadius: 2)
                                    .fill(Color.accentColor.opacity(0.7))
                                    .frame(width: max(1, proxy.size.width * item.element / maxP))
                            }
                            .frame(height: 10)
                            Text(String(format: "%.4f", item.element))
                                .font(.caption2.monospacedDigit())
                                .frame(width: 52, alignment: .trailing)
                        }
                    }
                }
                .help("Probability of k clicks")

                Text("Top patterns (lanes \(stats.modes.map(String.init).joined(separator: " ")))")
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(.secondary)
                ForEach(stats.topPatterns.prefix(5)) { pattern in
                    KeyValueRow(title: pattern.bits, value: String(format: "%.5f", pattern.probability))
                }
            }
            .padding(10)
            .background(
                RoundedRectangle(cornerRadius: 8)
                    .fill(palette.inputBackground)
                    .overlay(RoundedRectangle(cornerRadius: 8).stroke(palette.border, lineWidth: 1))
            )
        }
    }
}
