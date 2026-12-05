import SwiftUI
import AppKit

struct ThemePalette {
    let appBackground: Color
    let panel: Color
    let subpanel: Color
    let inputBackground: Color
    let border: Color
    let dashedBorder: Color
    let gridMinor: Color
    let gridMajor: Color

    static func resolve(_ theme: AppTheme) -> ThemePalette {
        switch theme {
        case .white:
            return ThemePalette(
                appBackground: Color(red: 0.945, green: 0.952, blue: 0.965),
                panel: .white,
                subpanel: Color(red: 0.965, green: 0.972, blue: 0.985),
                inputBackground: .white,
                border: Color.black.opacity(0.10),
                dashedBorder: Color.blue.opacity(0.45),
                gridMinor: Color.black.opacity(0.04),
                gridMajor: Color.black.opacity(0.08)
            )
        case .black:
            return ThemePalette(
                appBackground: Color(red: 0.07, green: 0.08, blue: 0.10),
                panel: Color(red: 0.10, green: 0.11, blue: 0.14),
                subpanel: Color(red: 0.13, green: 0.15, blue: 0.19),
                inputBackground: Color(red: 0.15, green: 0.17, blue: 0.21),
                border: Color.white.opacity(0.16),
                dashedBorder: Color.blue.opacity(0.60),
                gridMinor: Color.white.opacity(0.05),
                gridMajor: Color.white.opacity(0.12)
            )
        }
    }
}

struct StudioAppShellView: View {
    @EnvironmentObject private var store: StudioStore
    private var palette: ThemePalette { .resolve(store.theme) }

    var body: some View {
        VStack(spacing: 0) {
            GlobalTopBarView()
            Divider()

            HSplitView {
                LeftRailView()
                    .frame(minWidth: 220, idealWidth: 280, maxWidth: 340)
                    .layoutPriority(1)

                CenterWorkspaceView()
                    .frame(minWidth: 720, maxWidth: .infinity, maxHeight: .infinity)
                    .layoutPriority(0)

                RightInspectorView()
                    .frame(minWidth: 320, idealWidth: 380, maxWidth: 460)
                    .layoutPriority(2)
            }
            .frame(minHeight: 420)
            .frame(maxWidth: .infinity, maxHeight: .infinity)

            Divider()
            BottomPanelView()
                .frame(height: 220)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .font(.system(size: 13, weight: .regular, design: .default))
        .background(palette.appBackground.ignoresSafeArea())
        .sheet(isPresented: $store.isAnalysisPopupPresented) {
            AnalysisPopupWindowView()
                .environmentObject(store)
                .frame(minWidth: 1160, minHeight: 760)
        }
        .alert("Error, check your gates.", isPresented: $store.isRunBlockedAlertPresented) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(store.runBlockedAlertMessage)
        }
    }
}

private struct GlobalTopBarView: View {
    @EnvironmentObject private var store: StudioStore
    @State private var availableWidth: CGFloat = 0
    private var palette: ThemePalette { .resolve(store.theme) }
    private let horizontalInset: CGFloat = 14

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 10) {
                    Label("SchroSIM Intelligence", systemImage: "square.grid.2x2")
                        .font(.title3.weight(.semibold))
                    Text("| Photonic Quantum Circuit Simulator")
                        .font(.headline)
                        .foregroundStyle(.secondary)
                    Spacer()
                    Picker("Theme", selection: $store.theme) {
                        ForEach(AppTheme.allCases) { theme in
                            Text(theme.rawValue).tag(theme)
                        }
                    }
                    .pickerStyle(.segmented)
                    .frame(width: 170)
                    .labelsHidden()

                    HStack(spacing: 8) {
                        Button("New") { store.newAction() }
                            .keyboardShortcut("n", modifiers: [.command])
                        Button("Open") { store.openAction() }
                            .keyboardShortcut("o", modifiers: [.command])
                        Button("Save") { store.saveAction() }
                            .keyboardShortcut("s", modifiers: [.command])
                        Button("Save As") { store.saveAsAction() }
                            .keyboardShortcut("s", modifiers: [.command, .shift])
                        Button("Import Netlist") { store.importNetlistAction() }
                            .keyboardShortcut("i", modifiers: [.command, .shift])
                            .help("Import a qpp-netlist as photonic components")
                        Button("Export Netlist") { store.exportNetlistAction() }
                            .disabled(!store.canExportNetlist)
                            .help("Write edited component parameters back into the source netlist")
                    }
                }

                HStack(alignment: .bottom, spacing: 12) {
                    LabeledContentBlock(title: "Workspace") {
                        Picker("Workspace", selection: $store.workspace) {
                            ForEach(store.workspaces, id: \.self) { value in
                                Text(value).tag(value)
                            }
                        }
                        .pickerStyle(.menu)
                        .labelsHidden()
                        .frame(width: 210, alignment: .leading)
                    }

                    LabeledContentBlock(title: "Project") {
                        Picker("Project", selection: $store.project) {
                            ForEach(store.projects, id: \.self) { value in
                                Text(value).tag(value)
                            }
                        }
                        .pickerStyle(.menu)
                        .labelsHidden()
                        .frame(width: 210, alignment: .leading)
                    }

                    LabeledContentBlock(title: "Environment") {
                        Picker("Environment", selection: $store.environment) {
                            ForEach(EnvironmentBadge.allCases) { value in
                                Text(value.rawValue.uppercased()).tag(value)
                            }
                        }
                        .pickerStyle(.menu)
                        .labelsHidden()
                        .frame(width: 120, alignment: .leading)
                    }

                    LabeledContentBlock(title: "Role") {
                        Picker("Role", selection: $store.userRole) {
                            ForEach(UserRoleBadge.allCases) { role in
                                Text(role.rawValue).tag(role)
                            }
                        }
                        .pickerStyle(.menu)
                        .labelsHidden()
                        .frame(width: 105, alignment: .leading)
                    }

                    Spacer(minLength: 0)

                    HStack(spacing: 8) {
                        Button("Validate") { store.validateAction() }
                        Button("Compile") { store.compileAction() }
                        Button("Run") { Task { await store.runAction() } }
                            .buttonStyle(.borderedProminent)
                            .disabled(store.isRunning)
                        Button("Analysis") { store.analyzeAction() }
                            .buttonStyle(.bordered)
                        Button("Delete") { store.deleteSelection() }
                            .buttonStyle(.bordered)
                            .keyboardShortcut(.delete, modifiers: [])
                            .disabled(!store.canDeleteSelection)
                        Button("Export") { store.exportAction() }
                        RuntimePhaseIndicatorView()
                            .environmentObject(store)
                            .padding(.leading, 6)
                    }
                    .frame(maxWidth: .infinity, alignment: .trailing)
                    .padding(.trailing, 2)
                }
            }
            .frame(minWidth: max(0, availableWidth - (horizontalInset * 2)), alignment: .leading)
        }
        .padding(.horizontal, horizontalInset)
        .padding(.vertical, 10)
        .background(
            GeometryReader { proxy in
                Color.clear
                    .onAppear {
                        availableWidth = proxy.size.width
                    }
                    .onChange(of: proxy.size.width) { newValue in
                        availableWidth = newValue
                    }
            }
        )
        .background(palette.panel)
    }
}

private struct RuntimePhaseIndicatorView: View {
    @EnvironmentObject private var store: StudioStore

    private var phase: RuntimePhase {
        store.runtimePhase
    }

    private var isFlashing: Bool {
        phase == .compiling || phase == .running
    }

    private var phaseColor: Color {
        switch phase {
        case .standby:
            return Color.gray
        case .compiling:
            return Color.orange
        case .running:
            return Color.blue
        case .finished:
            return Color.green
        }
    }

    var body: some View {
        HStack(spacing: 7) {
            TimelineView(.animation(minimumInterval: 0.12, paused: !isFlashing)) { timeline in
                let now = timeline.date.timeIntervalSinceReferenceDate
                let oscillation = (sin(now * 7.0) + 1.0) * 0.5
                let opacity = isFlashing ? (0.35 + oscillation * 0.65) : 1.0
                let scale = isFlashing ? (0.90 + oscillation * 0.20) : 1.0

                Circle()
                    .fill(phaseColor)
                    .frame(width: 9, height: 9)
                    .scaleEffect(scale)
                    .opacity(opacity)
            }
            .frame(width: 11, height: 11)

            Text(phase.title)
                .font(.caption.weight(.semibold))
                .foregroundStyle(.primary)
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 4)
        .background(
            RoundedRectangle(cornerRadius: 8)
                .fill(phaseColor.opacity(0.12))
        )
        .overlay(
            RoundedRectangle(cornerRadius: 8)
                .stroke(phaseColor.opacity(0.30), lineWidth: 1)
        )
        .help("Runtime state: \(phase.title)")
    }
}

private struct LeftRailView: View {
    @EnvironmentObject private var store: StudioStore
    @State private var hoveredKind: GateKind?
    @State private var hoveredComponentText: String?
    private var palette: ThemePalette { .resolve(store.theme) }
    private var iconCoverageText: String {
        let total = GateKind.allCases.count
        let mapped = GateKind.allCases.filter { !$0.systemIcon.isEmpty }.count
        return "Icons \(mapped)/\(total)"
    }
    private var categorizedKinds: [(section: PaletteSection, items: [GateKind])] {
        PaletteSection.allCases.compactMap { section in
            let items = GateKind.allCases.filter { kind in
                kind.section == section && store.matchesSearch(kind) && store.matchesPaletteFilter(kind)
            }
            return items.isEmpty ? nil : (section, items)
        }
    }

    private func sectionTitle(_ section: PaletteSection) -> String {
        switch section {
        case .sourceAndStatePrep:
            return "Source & State Prep"
        case .gaussianOps:
            return "Gaussian Ops"
        case .nonGaussianOps:
            return "Non-Gaussian Ops"
        case .channels:
            return "Channels"
        case .measurements:
            return "Measurements"
        case .classicalControl:
            return "Control"
        }
    }

    private var primaryPaletteFilters: [PaletteFilter] {
        [.all, .gaussian, .nonGaussian, .channels]
    }

    private var secondaryPaletteFilters: [PaletteFilter] {
        [.measurement, .control]
    }

    private func paletteFilterChip(_ filter: PaletteFilter) -> some View {
        let isSelected = filter == store.paletteFilter
        return Button(filter.rawValue) {
            store.paletteFilter = filter
        }
        .buttonStyle(.plain)
        .font(.caption.weight(.semibold))
        .foregroundStyle(isSelected ? Color.white : Color.primary)
        .padding(.horizontal, 10)
        .padding(.vertical, 5)
        .background(
            Capsule()
                .fill(isSelected ? Color.accentColor : palette.inputBackground)
                .overlay(
                    Capsule()
                        .stroke(palette.border, lineWidth: isSelected ? 0 : 1)
                )
        )
    }

    var body: some View {
        CardSection {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 6) {
                    Image(systemName: "magnifyingglass")
                        .foregroundStyle(.secondary)
                    TextField("Search", text: $store.paletteSearch)
                        .textFieldStyle(.plain)
                        .font(.caption)
                }
                .padding(.horizontal, 8)
                .padding(.vertical, 7)
                .background(
                    RoundedRectangle(cornerRadius: 8)
                        .fill(palette.inputBackground)
                        .overlay(
                            RoundedRectangle(cornerRadius: 8)
                                .stroke(palette.border, lineWidth: 1)
                        )
                )

                VStack(alignment: .leading, spacing: 6) {
                    HStack(spacing: 6) {
                        ForEach(primaryPaletteFilters) { filter in
                            paletteFilterChip(filter)
                        }
                    }

                    HStack(spacing: 6) {
                        ForEach(secondaryPaletteFilters) { filter in
                            paletteFilterChip(filter)
                        }
                    }
                }
                .padding(.vertical, 2)

                ScrollView {
                    VStack(alignment: .leading, spacing: 10) {
                        ForEach(categorizedKinds, id: \.section) { group in
                            VStack(alignment: .leading, spacing: 8) {
                                HStack {
                                    Text(sectionTitle(group.section))
                                        .font(.caption.weight(.semibold))
                                        .foregroundStyle(.secondary)
                                    Spacer()
                                    Text("\(group.items.count)")
                                        .font(.caption2.monospacedDigit())
                                        .padding(.horizontal, 6)
                                        .padding(.vertical, 2)
                                        .background(
                                            Capsule()
                                                .fill(palette.inputBackground)
                                        )
                                }

                                LazyVGrid(
                                    columns: [GridItem(.adaptive(minimum: 44, maximum: 44), spacing: 8)],
                                    alignment: .leading,
                                    spacing: 8
                                ) {
                                    ForEach(group.items) { kind in
                                        PaletteIconCell(
                                            kind: kind,
                                            disabledReason: store.disabledReason(for: kind),
                                            theme: store.theme
                                        ) { isHovering in
                                            if isHovering {
                                                hoveredKind = kind
                                            } else if hoveredKind == kind {
                                                hoveredKind = nil
                                            }
                                        }
                                    }
                                }
                            }
                            .padding(8)
                            .background(
                                RoundedRectangle(cornerRadius: 10)
                                    .fill(palette.subpanel)
                                    .overlay(
                                        RoundedRectangle(cornerRadius: 10)
                                            .stroke(palette.border, lineWidth: 1)
                                    )
                            )
                        }

                        PhotonicPaletteSection { text in
                            hoveredComponentText = text
                        }
                        .environmentObject(store)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.vertical, 4)
                }

                Text(hoveredComponentText ?? hoveredKind?.hoverDisplayName ?? "Hover icons for descriptions")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.leading)
                    .frame(maxWidth: .infinity, minHeight: 32)

                Text(iconCoverageText)
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }
}

private struct PaletteIconCell: View {
    let kind: GateKind
    let disabledReason: String?
    let theme: AppTheme
    let onHoverState: (Bool) -> Void
    private var palette: ThemePalette { .resolve(theme) }

    var body: some View {
        let content = VStack(spacing: 4) {
            Image(systemName: kind.systemIcon)
                .font(.system(size: 16, weight: .semibold))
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
                            disabledReason == nil ? Color.blue.opacity(0.50) : Color.gray.opacity(0.35),
                            style: StrokeStyle(lineWidth: 1, dash: disabledReason == nil ? [5, 3] : [])
                        )
                )
        )
        .opacity(disabledReason == nil ? 1.0 : 0.45)
        .help(disabledReason ?? kind.hoverDisplayName)
        .onHover { isHovering in
            onHoverState(isHovering)
        }

        if disabledReason == nil {
            content.draggable(kind.rawValue)
        } else {
            content
        }
    }
}

private struct CenterWorkspaceView: View {
    @EnvironmentObject private var store: StudioStore
    @State private var zoom: CGFloat = 1.0
    @State private var committedZoom: CGFloat = 1.0
    @State private var panOffset: CGSize = .zero
    @State private var committedPanOffset: CGSize = .zero
    private var palette: ThemePalette { .resolve(store.theme) }
    private let slotWidth: CGFloat = 140
    private let slotHeight: CGFloat = 68
    private let laneLabelWidth: CGFloat = 110
    private let rowSpacing: CGFloat = 10
    private let columnSpacing: CGFloat = 8
    private let canvasPadding: CGFloat = 10
    private let timelineHeaderHeight: CGFloat = 24
    private let minZoom: CGFloat = 0.6
    private let maxZoom: CGFloat = 2.4

    var body: some View {
        CardSection(title: "WorkSpace") {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 14) {
                    Toggle("Grid", isOn: $store.showGrid)
                    Toggle("Connector", isOn: $store.showConnectors)
                    Toggle("Photon Live", isOn: $store.showPhotonFlow)
                    Toggle("Selection", isOn: $store.showSelection)
                    Toggle("Validation", isOn: $store.showValidation)
                    Spacer()
                    Text("Zoom \(Int(zoom * 100))%")
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(.secondary)
                    Button("Reset View") {
                        resetView()
                    }
                    .buttonStyle(.bordered)
                }
                .toggleStyle(.checkbox)
                .font(.caption)

                GeometryReader { proxy in
                    let viewportSize = proxy.size
                    let canvasSize = contentSize(for: viewportSize)
                    let laneTopInset = canvasPadding + timelineHeaderHeight

                    ZStack(alignment: .topLeading) {
                        RoundedRectangle(cornerRadius: 10)
                            .fill(palette.subpanel)
                            .overlay(
                                RoundedRectangle(cornerRadius: 10)
                                    .stroke(palette.border, lineWidth: 1)
                            )

                        if store.showGrid {
                            InfiniteMetricGridBackground(
                                theme: store.theme,
                                zoom: zoom,
                                panOffset: panOffset
                            )
                            .clipShape(RoundedRectangle(cornerRadius: 10))
                            .allowsHitTesting(false)
                        }

                        ZStack(alignment: .topLeading) {
                            SlotTimelineReferenceView(
                                slotCount: store.slotCount,
                                laneLabelWidth: laneLabelWidth,
                                slotWidth: slotWidth,
                                columnSpacing: columnSpacing,
                                leadingInset: canvasPadding,
                                topInset: canvasPadding
                            )

                            if store.showConnectors || store.showPhotonFlow {
                                ConnectorOverlayView(
                                    modeCount: store.modeCount,
                                    slotCount: store.slotCount,
                                    laneLabelWidth: laneLabelWidth,
                                    slotWidth: slotWidth,
                                    slotHeight: slotHeight,
                                    leadingInset: canvasPadding,
                                    topInset: laneTopInset,
                                    rowSpacing: rowSpacing,
                                    columnSpacing: columnSpacing,
                                    nodes: store.nodes,
                                    zoom: zoom,
                                    showConnectors: store.showConnectors,
                                    showPhotonFlow: store.showPhotonFlow
                                )
                            }

                            if store.showPhotonFlow {
                                PhotonMechanicalGateOverlayView(
                                    modeCount: store.modeCount,
                                    slotCount: store.slotCount,
                                    laneLabelWidth: laneLabelWidth,
                                    slotWidth: slotWidth,
                                    slotHeight: slotHeight,
                                    topInset: laneTopInset,
                                    rowSpacing: rowSpacing,
                                    columnSpacing: columnSpacing,
                                    leadingInset: canvasPadding,
                                    nodes: store.nodes,
                                    zoom: zoom
                                )
                            }

                            VStack(alignment: .leading, spacing: rowSpacing) {
                                ForEach(0..<store.modeCount, id: \.self) { mode in
                                    HStack(alignment: .center, spacing: columnSpacing) {
                                        VStack(alignment: .leading, spacing: 2) {
                                            Text("Mode \(mode)")
                                                .font(.headline)
                                                .lineLimit(1)
                                            Text("|0>")
                                                .font(.caption)
                                                .foregroundStyle(.secondary)
                                        }
                                        .padding(.horizontal, 6)
                                        .padding(.vertical, 6)
                                        .frame(width: laneLabelWidth, alignment: .leading)
                                        .background(
                                            RoundedRectangle(cornerRadius: 8)
                                                .fill(
                                                    (store.selectedModeIndex == mode && store.selectedNodeID == nil)
                                                        ? Color.accentColor.opacity(0.18)
                                                        : Color.clear
                                                )
                                        )
                                        .overlay(
                                            RoundedRectangle(cornerRadius: 8)
                                                .stroke(
                                                    (store.selectedModeIndex == mode && store.selectedNodeID == nil)
                                                        ? Color.accentColor.opacity(0.70)
                                                        : Color.clear,
                                                    lineWidth: 1
                                                )
                                        )
                                        .contentShape(RoundedRectangle(cornerRadius: 8))
                                        .onTapGesture {
                                            store.selectMode(mode)
                                        }

                                        if store.showPhotonFlow {
                                            Color.clear
                                                .frame(width: slotTrackWidth, height: slotHeight)
                                        } else {
                                            ForEach(0..<store.slotCount, id: \.self) { slot in
                                                CircuitSlotCellView(mode: mode, slot: slot)
                                                    .environmentObject(store)
                                            }
                                        }
                                    }
                                }

                                Button("+ Add Mode") {
                                    store.addModeLane()
                                }
                                .buttonStyle(.bordered)

                                HStack(spacing: 8) {
                                    Button("+ Add Column") {
                                        store.addSlotColumn()
                                    }
                                    .buttonStyle(.bordered)

                                    Button("- Remove Column") {
                                        store.removeSlotColumn()
                                    }
                                    .buttonStyle(.bordered)
                                    .disabled(store.slotCount <= 1)
                                }
                            }
                            .padding(.top, laneTopInset)
                            .padding(.leading, canvasPadding)
                            .padding(.trailing, canvasPadding)
                            .padding(.bottom, canvasPadding)
                            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)

                            PhotonicComponentBlocksOverlay(
                                laneLabelWidth: laneLabelWidth,
                                slotWidth: slotWidth,
                                slotHeight: slotHeight,
                                rowSpacing: rowSpacing,
                                columnSpacing: columnSpacing,
                                leadingInset: canvasPadding,
                                topInset: laneTopInset
                            )
                            .environmentObject(store)
                        }
                        .frame(width: canvasSize.width, height: canvasSize.height, alignment: .topLeading)
                        .scaleEffect(zoom, anchor: .topLeading)
                        .offset(panOffset)
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                    .contentShape(Rectangle())
                    .clipShape(RoundedRectangle(cornerRadius: 10))
                    .gesture(panGesture(viewportSize: viewportSize, canvasSize: canvasSize))
                    .simultaneousGesture(zoomGesture(viewportSize: viewportSize, canvasSize: canvasSize))
                    .background(
                        MouseWheelMonitor { deltaY, location in
                            zoomWithMouseWheel(
                                deltaY: deltaY,
                                cursorPosition: location,
                                viewportSize: viewportSize,
                                canvasSize: canvasSize
                            )
                        }
                    )
                    .onAppear {
                        normalizeView(viewportSize: viewportSize, canvasSize: canvasSize)
                    }
                    .onChange(of: viewportSize) { newViewportSize in
                        normalizeView(
                            viewportSize: newViewportSize,
                            canvasSize: contentSize(for: newViewportSize)
                        )
                    }
                    .onChange(of: store.modeCount) { _ in
                        normalizeView(viewportSize: viewportSize, canvasSize: canvasSize)
                    }
                    .onChange(of: store.slotCount) { _ in
                        normalizeView(viewportSize: viewportSize, canvasSize: canvasSize)
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)

                MinimapView(
                    modeCount: store.modeCount,
                    slotCount: store.slotCount,
                    nodes: store.nodes,
                    components: store.photonic.components,
                    theme: store.theme
                )
                .frame(height: 70)
            }
        }
    }

    private func contentSize(for viewport: CGSize) -> CGSize {
        let lanesWidth = laneLabelWidth
            + columnSpacing
            + CGFloat(store.slotCount) * slotWidth
            + CGFloat(max(store.slotCount - 1, 0)) * columnSpacing
            + canvasPadding * 2
        let lanesHeight = CGFloat(store.modeCount) * slotHeight
            + CGFloat(max(store.modeCount - 1, 0)) * rowSpacing
            + timelineHeaderHeight
            + 84
            + canvasPadding * 2
        return CGSize(
            width: max(viewport.width, lanesWidth),
            height: max(viewport.height, lanesHeight)
        )
    }

    private var slotTrackWidth: CGFloat {
        CGFloat(store.slotCount) * slotWidth
            + CGFloat(max(store.slotCount - 1, 0)) * columnSpacing
    }

    private func resetView() {
        committedZoom = 1.0
        zoom = 1.0
        committedPanOffset = .zero
        panOffset = .zero
    }

    private func clampedZoom(_ proposed: CGFloat) -> CGFloat {
        min(max(proposed, minZoom), maxZoom)
    }

    private func clampedOffset(
        _ proposed: CGSize,
        viewportSize: CGSize,
        canvasSize: CGSize,
        zoomScale: CGFloat
    ) -> CGSize {
        let contentWidth = canvasSize.width * zoomScale
        let contentHeight = canvasSize.height * zoomScale
        let slack: CGFloat = 96
        let overflowX = max(0, contentWidth - viewportSize.width)
        let overflowY = max(0, contentHeight - viewportSize.height)
        let minX = -overflowX - slack
        let maxX = slack
        let minY = -overflowY - slack
        let maxY = slack
        return CGSize(
            width: min(max(proposed.width, minX), maxX),
            height: min(max(proposed.height, minY), maxY)
        )
    }

    private func normalizeView(viewportSize: CGSize, canvasSize: CGSize) {
        let normalized = clampedOffset(
            committedPanOffset,
            viewportSize: viewportSize,
            canvasSize: canvasSize,
            zoomScale: committedZoom
        )
        committedPanOffset = normalized
        panOffset = normalized
    }

    private func panGesture(viewportSize: CGSize, canvasSize: CGSize) -> some Gesture {
        DragGesture(minimumDistance: 4)
            .onChanged { value in
                let proposed = CGSize(
                    width: committedPanOffset.width + value.translation.width,
                    height: committedPanOffset.height + value.translation.height
                )
                panOffset = clampedOffset(
                    proposed,
                    viewportSize: viewportSize,
                    canvasSize: canvasSize,
                    zoomScale: zoom
                )
            }
            .onEnded { value in
                let proposed = CGSize(
                    width: committedPanOffset.width + value.translation.width,
                    height: committedPanOffset.height + value.translation.height
                )
                committedPanOffset = clampedOffset(
                    proposed,
                    viewportSize: viewportSize,
                    canvasSize: canvasSize,
                    zoomScale: zoom
                )
                panOffset = committedPanOffset
            }
    }

    private func zoomGesture(viewportSize: CGSize, canvasSize: CGSize) -> some Gesture {
        MagnificationGesture()
            .onChanged { value in
                let nextZoom = clampedZoom(committedZoom * value)
                zoom = nextZoom
                panOffset = clampedOffset(
                    panOffset,
                    viewportSize: viewportSize,
                    canvasSize: canvasSize,
                    zoomScale: nextZoom
                )
            }
            .onEnded { value in
                committedZoom = clampedZoom(committedZoom * value)
                zoom = committedZoom
                committedPanOffset = clampedOffset(
                    panOffset,
                    viewportSize: viewportSize,
                    canvasSize: canvasSize,
                    zoomScale: committedZoom
                )
                panOffset = committedPanOffset
            }
    }

    private func zoomWithMouseWheel(
        deltaY: CGFloat,
        cursorPosition: CGPoint,
        viewportSize: CGSize,
        canvasSize: CGSize
    ) {
        guard deltaY != 0 else { return }

        let multiplier = exp(deltaY * 0.01)
        let nextZoom = clampedZoom(committedZoom * multiplier)
        let zoomFactor = nextZoom / max(committedZoom, 0.0001)

        let nextOffset = CGSize(
            width: cursorPosition.x - (cursorPosition.x - committedPanOffset.width) * zoomFactor,
            height: cursorPosition.y - (cursorPosition.y - committedPanOffset.height) * zoomFactor
        )

        committedZoom = nextZoom
        zoom = nextZoom
        committedPanOffset = clampedOffset(
            nextOffset,
            viewportSize: viewportSize,
            canvasSize: canvasSize,
            zoomScale: nextZoom
        )
        panOffset = committedPanOffset
    }
}

private struct MouseWheelMonitor: NSViewRepresentable {
    let onScroll: (CGFloat, CGPoint) -> Void

    func makeNSView(context: Context) -> TrackingView {
        let view = TrackingView()
        view.onScroll = onScroll
        return view
    }

    func updateNSView(_ nsView: TrackingView, context: Context) {
        nsView.onScroll = onScroll
    }

    final class TrackingView: NSView {
        var onScroll: ((CGFloat, CGPoint) -> Void)?
        private var monitor: Any?

        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            installMonitorIfNeeded()
        }

        override func removeFromSuperview() {
            super.removeFromSuperview()
            removeMonitorIfNeeded()
        }

        deinit {
            removeMonitorIfNeeded()
        }

        private func installMonitorIfNeeded() {
            guard monitor == nil else { return }

            monitor = NSEvent.addLocalMonitorForEvents(matching: [.scrollWheel]) { [weak self] event in
                guard let self else { return event }
                let location = self.convert(event.locationInWindow, from: nil)
                guard self.bounds.contains(location) else { return event }
                self.onScroll?(event.scrollingDeltaY, location)
                return nil
            }
        }

        private func removeMonitorIfNeeded() {
            guard let monitor else { return }
            NSEvent.removeMonitor(monitor)
            self.monitor = nil
        }
    }
}

/// Makes an occupied canvas cell draggable so its gate can be moved to another cell.
private struct MoveDragModifier: ViewModifier {
    let payload: String?

    func body(content: Content) -> some View {
        if let payload {
            content.draggable(payload)
        } else {
            content
        }
    }
}

private struct CircuitSlotCellView: View {
    @EnvironmentObject private var store: StudioStore
    let mode: Int
    let slot: Int

    @State private var isTargeted = false
    private var palette: ThemePalette { .resolve(store.theme) }
    private var node: CircuitNode? {
        store.nodeAt(mode: mode, slot: slot)
    }
    private var isSelected: Bool {
        store.showSelection && node?.id == store.selectedNodeID
    }
    private var validationColor: Color? {
        guard store.showValidation, let node else { return nil }
        switch store.validationSeverity(for: node) {
        case .error:
            return .red
        case .warning:
            return .orange
        case .info:
            return .blue
        case .none:
            break
        }
        return nil
    }

    var body: some View {
        ZStack(alignment: .topTrailing) {
            VStack(alignment: .leading, spacing: 4) {
                if let node {
                    HStack(spacing: 8) {
                        Image(systemName: node.kind.systemIcon)
                            .font(.caption.weight(.semibold))
                            .frame(width: 18)
                        Text(node.kind.displayName)
                            .font(.subheadline.weight(.semibold))
                            .lineLimit(1)
                    }

                    Text(node.subtitle)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                } else {
                    VStack(spacing: 2) {
                        Text("Drop")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.blue)
                        Text("+")
                            .font(.headline.weight(.bold))
                            .foregroundStyle(.blue)
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
            .padding(8)
            .frame(width: 140, height: 68, alignment: .leading)
            .background(
                RoundedRectangle(cornerRadius: 8)
                    .fill(node == nil ? palette.subpanel : palette.inputBackground)
                    .overlay(
                        RoundedRectangle(cornerRadius: 8)
                            .stroke(
                                isSelected ? Color.accentColor :
                                    (isTargeted ? Color.blue : (validationColor ?? palette.border)),
                                style: StrokeStyle(
                                    lineWidth: isSelected || validationColor != nil ? 2 : 1,
                                    dash: node == nil ? [5, 4] : []
                                )
                            )
                    )
            )

            if let validationColor {
                Image(systemName: "exclamationmark.circle.fill")
                    .font(.caption)
                    .foregroundStyle(validationColor)
                    .padding(5)
            }
        }
        .contentShape(RoundedRectangle(cornerRadius: 8))
        .onTapGesture {
            store.selectNode(node)
        }
        .modifier(MoveDragModifier(payload: node.map { StudioStore.moveDragPrefix + $0.id.uuidString }))
        .dropDestination(for: String.self) { items, _ in
            guard let first = items.first else { return false }
            store.handleDrop(kindRawValue: first, mode: mode, slot: slot)
            return true
        } isTargeted: { targeted in
            isTargeted = targeted
        }
    }
}

private struct ConnectorOverlayView: View {
    let modeCount: Int
    let slotCount: Int
    let laneLabelWidth: CGFloat
    let slotWidth: CGFloat
    let slotHeight: CGFloat
    let leadingInset: CGFloat
    let topInset: CGFloat
    let rowSpacing: CGFloat
    let columnSpacing: CGFloat
    let nodes: [CircuitNode]
    let zoom: CGFloat
    let showConnectors: Bool
    let showPhotonFlow: Bool

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 30.0, paused: !showPhotonFlow)) { timeline in
            let t = timeline.date.timeIntervalSinceReferenceDate

            Canvas { context, _ in
                guard modeCount > 0, slotCount > 0 else { return }

                let startX = leftLaneX
                let endX = rightLaneX
                let baseWidth = max(0.9, 1.8 / max(zoom, 0.01))
                let strong = Color.black.opacity(0.62)
                let medium = Color.black.opacity(0.48)
                let groupedBySlot = Dictionary(grouping: nodes) { $0.slot }
                let laneLength = max(endX - startX, 1)

                if showConnectors {
                    for mode in 0..<modeCount {
                        let y = laneCenterY(mode)
                        var lanePath = Path()
                        lanePath.move(to: CGPoint(x: startX, y: y))
                        lanePath.addLine(to: CGPoint(x: endX, y: y))
                        context.stroke(
                            lanePath,
                            with: .color(medium),
                            style: StrokeStyle(lineWidth: baseWidth, lineCap: .round, lineJoin: .round)
                        )
                    }

                    for slot in 0..<slotCount {
                        guard let slotNodes = groupedBySlot[slot], slotNodes.count > 1 else { continue }
                        let x = slotCenterX(slot)
                        let sortedModes = slotNodes.map(\.mode).sorted()

                        for idx in 0..<(sortedModes.count - 1) {
                            let m0 = sortedModes[idx]
                            let m1 = sortedModes[idx + 1]
                            var verticalPath = Path()
                            verticalPath.move(to: CGPoint(x: x, y: laneCenterY(m0)))
                            verticalPath.addLine(to: CGPoint(x: x, y: laneCenterY(m1)))
                            context.stroke(
                                verticalPath,
                                with: .color(strong),
                                style: StrokeStyle(lineWidth: baseWidth, lineCap: .round, lineJoin: .round)
                            )
                        }
                    }

                    let nodeLaneSlotKeys = Set(nodes.map { "\($0.mode):\($0.slot)" })
                    let dotRadius = max(1.4, 2.6 / max(zoom, 0.01))
                    for mode in 0..<modeCount {
                        let y = laneCenterY(mode)
                        for slot in 0..<slotCount {
                            guard nodeLaneSlotKeys.contains("\(mode):\(slot)") else { continue }
                            let x = slotCenterX(slot)
                            let rect = CGRect(
                                x: x - dotRadius,
                                y: y - dotRadius,
                                width: dotRadius * 2,
                                height: dotRadius * 2
                            )
                            context.fill(Path(ellipseIn: rect), with: .color(Color.black.opacity(0.78)))
                        }
                    }
                }

                if showPhotonFlow {
                    let speed = 0.09
                    let normalized = CGFloat((t * speed).truncatingRemainder(dividingBy: 1))
                    let pulseRadius = max(1.4, 2.8 / max(zoom, 0.01))
                    let packetOffsets: [Double] = [0.0, 0.5]
                    let stationRadius = max(1.5, 2.2 / max(zoom, 0.01))
                    let nodeLaneSlotKeys = Set(nodes.map { "\($0.mode):\($0.slot)" })

                    // Flat 2D waveguide tracks.
                    for mode in 0..<modeCount {
                        let y = laneCenterY(mode)
                        var waveguide = Path()
                        waveguide.move(to: CGPoint(x: startX, y: y))
                        waveguide.addLine(to: CGPoint(x: endX, y: y))
                        context.stroke(
                            waveguide,
                            with: .color(Color.white.opacity(0.62)),
                            style: StrokeStyle(
                                lineWidth: max(0.8, baseWidth * 0.95),
                                lineCap: .round,
                                lineJoin: .round
                            )
                        )
                    }

                    // Vertical coupler waveguides.
                    for slot in 0..<slotCount {
                        guard let slotNodes = groupedBySlot[slot], slotNodes.count > 1 else { continue }
                        let x = slotCenterX(slot)
                        let sortedModes = slotNodes.map(\.mode).sorted()
                        let y0 = laneCenterY(sortedModes.first ?? 0)
                        let y1 = laneCenterY(sortedModes.last ?? 0)

                        var coupler = Path()
                        coupler.move(to: CGPoint(x: x, y: y0))
                        coupler.addLine(to: CGPoint(x: x, y: y1))
                        context.stroke(
                            coupler,
                            with: .color(Color.white.opacity(0.55)),
                            style: StrokeStyle(lineWidth: max(0.9, baseWidth), lineCap: .round, lineJoin: .round)
                        )
                    }

                    // Static checkpoints along slots (green for idle, cyan for active node positions).
                    for mode in 0..<modeCount {
                        let y = laneCenterY(mode)
                        for slot in 0..<slotCount {
                            let x = slotCenterX(slot)
                            let rect = CGRect(
                                x: x - stationRadius,
                                y: y - stationRadius,
                                width: stationRadius * 2,
                                height: stationRadius * 2
                            )
                            let hasNode = nodeLaneSlotKeys.contains("\(mode):\(slot)")
                            let color = hasNode ? Color.cyan.opacity(0.92) : Color.green.opacity(0.75)
                            context.fill(Path(ellipseIn: rect), with: .color(color))
                        }
                    }

                    for mode in 0..<modeCount {
                        let y = laneCenterY(mode)

                        for offset in packetOffsets {
                            let phase = CGFloat((Double(normalized) + offset).truncatingRemainder(dividingBy: 1))
                            let x = startX + laneLength * phase

                            let glowRect = CGRect(
                                x: x - pulseRadius * 1.9,
                                y: y - pulseRadius * 1.9,
                                width: pulseRadius * 3.8,
                                height: pulseRadius * 3.8
                            )
                            context.fill(Path(ellipseIn: glowRect), with: .color(Color.cyan.opacity(0.22)))

                            let coreRect = CGRect(
                                x: x - pulseRadius,
                                y: y - pulseRadius,
                                width: pulseRadius * 2,
                                height: pulseRadius * 2
                            )
                            let coreColor = offset == 0 ? Color.cyan.opacity(0.96) : Color.green.opacity(0.92)
                            context.fill(Path(ellipseIn: coreRect), with: .color(coreColor))
                        }
                    }

                    // Coupling interaction pulses.
                    for slot in 0..<slotCount {
                        guard let slotNodes = groupedBySlot[slot], slotNodes.count > 1 else { continue }
                        let x = slotCenterX(slot)
                        let sortedModes = slotNodes.map(\.mode).sorted()

                        for idx in 0..<(sortedModes.count - 1) {
                            let m0 = sortedModes[idx]
                            let m1 = sortedModes[idx + 1]
                            let y0 = laneCenterY(m0)
                            let y1 = laneCenterY(m1)
                            let travel = CGFloat((t * 0.25 + Double(slot) * 0.13).truncatingRemainder(dividingBy: 1))
                            let y = y0 + (y1 - y0) * travel

                        let couplingRect = CGRect(
                            x: x - pulseRadius * 0.9,
                            y: y - pulseRadius * 0.9,
                            width: pulseRadius * 1.8,
                            height: pulseRadius * 1.8
                        )
                        context.fill(Path(ellipseIn: couplingRect), with: .color(Color.green.opacity(0.9)))
                    }
                }
                }
            }
        }
        .allowsHitTesting(false)
    }

    private var leftLaneX: CGFloat {
        leadingInset + laneLabelWidth + columnSpacing + 6
    }

    private var rightLaneX: CGFloat {
        leftLaneX + CGFloat(slotCount) * slotWidth + CGFloat(max(slotCount - 1, 0)) * columnSpacing - 12
    }

    private func laneCenterY(_ mode: Int) -> CGFloat {
        topInset + CGFloat(mode) * (slotHeight + rowSpacing) + slotHeight / 2
    }

    private func slotCenterX(_ slot: Int) -> CGFloat {
        leftLaneX + CGFloat(slot) * (slotWidth + columnSpacing) + slotWidth / 2
    }
}

private struct PhotonMechanicalGateOverlayView: View {
    let modeCount: Int
    let slotCount: Int
    let laneLabelWidth: CGFloat
    let slotWidth: CGFloat
    let slotHeight: CGFloat
    let topInset: CGFloat
    let rowSpacing: CGFloat
    let columnSpacing: CGFloat
    let leadingInset: CGFloat
    let nodes: [CircuitNode]
    let zoom: CGFloat

    var body: some View {
        let markerScale = max(0.75, min(1.35, 1.0 / max(zoom, 0.01)))

        ZStack(alignment: .topLeading) {
            Canvas { context, _ in
                guard modeCount > 0, slotCount > 0 else { return }

                let groupedBySlot = Dictionary(grouping: nodes) { $0.slot }
                let mechanicLineWidth = max(0.8, 1.4 / max(zoom, 0.01))

                for mode in 0..<modeCount {
                    let y = laneCenterY(mode)
                    var guide = Path()
                    guide.move(to: CGPoint(x: leftSlotX - slotWidth * 0.5, y: y))
                    guide.addLine(to: CGPoint(x: rightSlotX + slotWidth * 0.5, y: y))
                    context.stroke(
                        guide,
                        with: .color(Color.white.opacity(0.10)),
                        style: StrokeStyle(lineWidth: mechanicLineWidth, lineCap: .round, dash: [6, 4])
                    )
                }

                // Mechanical coupling columns (for multi-mode interactions like BS in same slot).
                for slot in 0..<slotCount {
                    guard let slotNodes = groupedBySlot[slot], slotNodes.count > 1 else { continue }
                    let x = slotCenterX(slot)
                    let sortedModes = slotNodes.map(\.mode).sorted()
                    let y0 = laneCenterY(sortedModes.first ?? 0)
                    let y1 = laneCenterY(sortedModes.last ?? 0)

                    var couplingPath = Path()
                    couplingPath.move(to: CGPoint(x: x, y: y0))
                    couplingPath.addLine(to: CGPoint(x: x, y: y1))
                    context.stroke(
                        couplingPath,
                        with: .color(Color.cyan.opacity(0.35)),
                        style: StrokeStyle(lineWidth: mechanicLineWidth * 1.1, lineCap: .round)
                    )

                    let jointRadius = 3.2 * markerScale
                    for mode in Set(slotNodes.map(\.mode)) {
                        let y = laneCenterY(mode)
                        let rect = CGRect(
                            x: x - jointRadius,
                            y: y - jointRadius,
                            width: jointRadius * 2,
                            height: jointRadius * 2
                        )
                        context.fill(Path(ellipseIn: rect), with: .color(Color.cyan.opacity(0.88)))
                    }
                }
            }

            ForEach(visibleNodes) { node in
                photonNodeIcon(for: node, markerScale: markerScale)
                    .position(x: slotCenterX(node.slot), y: laneCenterY(node.mode))
            }
        }
        .allowsHitTesting(false)
    }

    private var visibleNodes: [CircuitNode] {
        nodes.filter { node in
            node.mode >= 0 && node.mode < modeCount && node.slot >= 0 && node.slot < slotCount
        }
    }

    private func photonNodeIcon(for node: CircuitNode, markerScale: CGFloat) -> some View {
        let tint = color(for: node.kind)
        let badgeDiameter = max(14.0, 18.0 * markerScale)
        let iconSize = max(9.0, 11.5 * markerScale)
        let symbolName = node.kind.systemIcon.isEmpty ? "questionmark.circle" : node.kind.systemIcon

        return ZStack {
            Circle()
                .fill(Color.black.opacity(0.58))

            Circle()
                .stroke(tint.opacity(0.85), lineWidth: max(1.0, 1.3 * markerScale))

            Image(systemName: symbolName)
                .font(.system(size: iconSize, weight: .semibold))
                .symbolRenderingMode(.monochrome)
                .foregroundStyle(.white)
        }
        .frame(width: badgeDiameter, height: badgeDiameter)
        .shadow(color: tint.opacity(0.26), radius: max(1.0, 2.0 * markerScale))
        .help(node.kind.hoverDisplayName)
    }

    private func color(for kind: GateKind) -> Color {
        switch kind.primaryFilter {
        case .gaussian:
            return Color.cyan.opacity(0.94)
        case .nonGaussian:
            return Color.green.opacity(0.90)
        case .channels:
            return Color.orange.opacity(0.92)
        case .measurement:
            return Color.red.opacity(0.92)
        case .control:
            return Color.gray.opacity(0.90)
        case .all:
            return Color.cyan.opacity(0.95)
        }
    }

    private var leftSlotX: CGFloat {
        leadingInset + laneLabelWidth + columnSpacing + slotWidth / 2
    }

    private var rightSlotX: CGFloat {
        leftSlotX + CGFloat(max(slotCount - 1, 0)) * (slotWidth + columnSpacing)
    }

    private func laneCenterY(_ mode: Int) -> CGFloat {
        topInset + CGFloat(mode) * (slotHeight + rowSpacing) + slotHeight / 2
    }

    private func slotCenterX(_ slot: Int) -> CGFloat {
        leftSlotX + CGFloat(slot) * (slotWidth + columnSpacing)
    }
}

private struct InfiniteMetricGridBackground: View {
    let theme: AppTheme
    let zoom: CGFloat
    let panOffset: CGSize
    private var palette: ThemePalette { .resolve(theme) }

    var body: some View {
        GeometryReader { _ in
            Canvas { context, size in
                let minorStep = max(8, 24 * zoom)
                let majorStep = minorStep * 5
                let startMinorX = positiveModulo(panOffset.width, by: minorStep)
                let startMinorY = positiveModulo(panOffset.height, by: minorStep)
                let startMajorX = positiveModulo(panOffset.width, by: majorStep)
                let startMajorY = positiveModulo(panOffset.height, by: majorStep)

                var x = startMinorX
                while x <= size.width + minorStep {
                    let px = pixelAligned(x)
                    var path = Path()
                    path.move(to: CGPoint(x: px, y: 0))
                    path.addLine(to: CGPoint(x: px, y: size.height))
                    context.stroke(path, with: .color(palette.gridMinor), lineWidth: 0.8)
                    x += minorStep
                }

                var y = startMinorY
                while y <= size.height + minorStep {
                    let py = pixelAligned(y)
                    var path = Path()
                    path.move(to: CGPoint(x: 0, y: py))
                    path.addLine(to: CGPoint(x: size.width, y: py))
                    context.stroke(path, with: .color(palette.gridMinor), lineWidth: 0.8)
                    y += minorStep
                }

                x = startMajorX
                while x <= size.width + majorStep {
                    let px = pixelAligned(x)
                    var path = Path()
                    path.move(to: CGPoint(x: px, y: 0))
                    path.addLine(to: CGPoint(x: px, y: size.height))
                    context.stroke(path, with: .color(palette.gridMajor), lineWidth: 1.0)
                    x += majorStep
                }

                y = startMajorY
                while y <= size.height + majorStep {
                    let py = pixelAligned(y)
                    var path = Path()
                    path.move(to: CGPoint(x: 0, y: py))
                    path.addLine(to: CGPoint(x: size.width, y: py))
                    context.stroke(path, with: .color(palette.gridMajor), lineWidth: 1.0)
                    y += majorStep
                }
            }
        }
    }

    private func positiveModulo(_ value: CGFloat, by modulus: CGFloat) -> CGFloat {
        guard modulus > 0 else { return 0 }
        let result = value.truncatingRemainder(dividingBy: modulus)
        return result >= 0 ? result : (result + modulus)
    }

    private func pixelAligned(_ value: CGFloat) -> CGFloat {
        floor(value) + 0.5
    }
}

private struct MinimapView: View {
    let modeCount: Int
    let slotCount: Int
    let nodes: [CircuitNode]
    var components: [PhotonicComponent] = []
    let theme: AppTheme
    private var palette: ThemePalette { .resolve(theme) }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("Minimap")
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)

            Canvas { context, size in
                let safeModes = max(modeCount, 1)
                let safeSlots = max(slotCount, 1)
                let cellWidth = size.width / CGFloat(safeSlots)
                let cellHeight = size.height / CGFloat(safeModes)

                let bg = Path(CGRect(origin: .zero, size: size))
                context.fill(bg, with: .color(palette.subpanel))

                for mode in 0...safeModes {
                    let y = CGFloat(mode) * cellHeight
                    var path = Path()
                    path.move(to: CGPoint(x: 0, y: y))
                    path.addLine(to: CGPoint(x: size.width, y: y))
                    context.stroke(path, with: .color(palette.gridMinor), lineWidth: 0.8)
                }

                for slot in 0...safeSlots {
                    let x = CGFloat(slot) * cellWidth
                    var path = Path()
                    path.move(to: CGPoint(x: x, y: 0))
                    path.addLine(to: CGPoint(x: x, y: size.height))
                    context.stroke(path, with: .color(palette.gridMinor), lineWidth: 0.8)
                }

                for node in nodes {
                    guard node.mode >= 0, node.mode < safeModes, node.slot >= 0, node.slot < safeSlots else { continue }
                    let rect = CGRect(
                        x: CGFloat(node.slot) * cellWidth + 1,
                        y: CGFloat(node.mode) * cellHeight + 1,
                        width: max(2, cellWidth - 2),
                        height: max(2, cellHeight - 2)
                    )
                    context.fill(
                        Path(roundedRect: rect, cornerRadius: 2),
                        with: .color(Color.accentColor.opacity(0.75))
                    )
                }

                for component in components {
                    guard component.mode >= 0, component.mode < safeModes,
                          component.slot >= 0, component.slot < safeSlots else { continue }
                    let lanes = min(component.span, safeModes - component.mode)
                    let rect = CGRect(
                        x: CGFloat(component.slot) * cellWidth + 1,
                        y: CGFloat(component.mode) * cellHeight + 1,
                        width: max(2, cellWidth - 2),
                        height: max(2, CGFloat(lanes) * cellHeight - 2)
                    )
                    context.fill(
                        Path(roundedRect: rect, cornerRadius: 2),
                        with: .color(component.kind.tint.opacity(0.75))
                    )
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: 8))
            .overlay(
                RoundedRectangle(cornerRadius: 8)
                    .stroke(palette.border, lineWidth: 1)
            )
        }
    }
}

private struct SlotTimelineReferenceView: View {
    let slotCount: Int
    let laneLabelWidth: CGFloat
    let slotWidth: CGFloat
    let columnSpacing: CGFloat
    let leadingInset: CGFloat
    let topInset: CGFloat

    var body: some View {
        let safeSlotCount = max(slotCount, 1)

        Canvas { context, _ in
            let axisY = topInset + 18
            let firstX = leadingInset + laneLabelWidth + columnSpacing
            let stepX = slotWidth + columnSpacing
            let lastX = firstX
                + CGFloat(safeSlotCount) * slotWidth
                + CGFloat(max(safeSlotCount - 1, 0)) * columnSpacing

            var axisPath = Path()
            axisPath.move(to: CGPoint(x: firstX, y: axisY))
            axisPath.addLine(to: CGPoint(x: lastX, y: axisY))
            context.stroke(axisPath, with: .color(Color.secondary.opacity(0.70)), lineWidth: 1)

            for slot in 0..<safeSlotCount {
                let x = firstX + CGFloat(slot) * stepX
                var tickPath = Path()
                tickPath.move(to: CGPoint(x: x, y: axisY - 5))
                tickPath.addLine(to: CGPoint(x: x, y: axisY + 5))
                context.stroke(tickPath, with: .color(Color.secondary.opacity(0.70)), lineWidth: 1)

                context.draw(
                    Text("t\(slot)")
                        .font(.caption2.monospacedDigit())
                        .foregroundColor(.secondary),
                    at: CGPoint(x: x + 4, y: axisY - 12),
                    anchor: .leading
                )
            }
        }
        .frame(height: topInset + 24, alignment: .topLeading)
        .allowsHitTesting(false)
    }
}

private struct RightInspectorView: View {
    @EnvironmentObject private var store: StudioStore

    var body: some View {
        CardSection {
            VStack(alignment: .leading, spacing: 10) {
                Picker("InspectorTab", selection: $store.rightInspectorTab) {
                    ForEach(RightInspectorTab.allCases) { tab in
                        Text(tab.title).tag(tab)
                    }
                }
                .pickerStyle(.segmented)
                .labelsHidden()

                ScrollView(.vertical, showsIndicators: true) {
                    VStack(alignment: .leading, spacing: 10) {
                        switch store.rightInspectorTab {
                        case .selectionInspector:
                            SelectionInspectorView()
                        case .circuitConfigInspector:
                            CircuitConfigInspectorView()
                        case .statusInspector:
                            StatusInspectorView()
                        case .quantumStateInspector:
                            QuantumStateInspectorView()
                        }

                        ProvenanceInspectorView()
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
        }
    }
}

private struct SelectionInspectorView: View {
    @EnvironmentObject private var store: StudioStore
    private var palette: ThemePalette { .resolve(store.theme) }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Selection Panel")
                .font(.headline)

            if let component = store.selectedComponent {
                PhotonicComponentInspectorView(component: component)
                    .environmentObject(store)
            } else if let node = store.selectedNode {
                Text("Gate Parameter Form")
                    .font(.subheadline.weight(.semibold))
                KeyValueRow(title: "Type", value: node.kind.displayName)
                KeyValueRow(title: "Mode", value: "\(node.mode)")
                KeyValueRow(title: "Slot", value: "\(node.slot)")

                if let label = node.kind.primaryParamLabel {
                    NumericParameterEditor(
                        title: label,
                        value: Binding(
                            get: { store.selectedNode?.paramA ?? 0.0 },
                            set: { store.updateSelectedPrimaryParam($0) }
                        ),
                        suggestedRange: node.kind.primaryParamRange
                    )
                }

                if let label = node.kind.secondaryParamLabel {
                    NumericParameterEditor(
                        title: label,
                        value: Binding(
                            get: { store.selectedNode?.paramB ?? 0.0 },
                            set: { store.updateSelectedSecondaryParam($0) }
                        ),
                        suggestedRange: node.kind.secondaryParamRange
                    )
                }

                VStack(alignment: .leading, spacing: 4) {
                    Text("Validation")
                        .font(.subheadline.weight(.semibold))
                    let scopedIssues = store.issues(for: node).filter { $0.severity != .info }
                    if scopedIssues.isEmpty {
                        Text("No active warnings")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    } else {
                        ForEach(scopedIssues) { issue in
                            HStack(alignment: .top, spacing: 6) {
                                Text(issue.severity.rawValue)
                                    .font(.caption2.weight(.semibold))
                                    .foregroundStyle(color(for: issue.severity))
                                    .frame(width: 54, alignment: .leading)
                                Text(issue.message)
                                    .font(.caption)
                                    .foregroundStyle(color(for: issue.severity))
                                    .frame(maxWidth: .infinity, alignment: .leading)
                            }
                        }
                    }
                }

                VStack(alignment: .leading, spacing: 4) {
                    Text("Policy Status")
                        .font(.subheadline.weight(.semibold))
                    Text(store.disabledReason(for: node.kind) == nil ? "Compliant" : "Blocked")
                        .font(.caption.weight(.semibold))
                        .padding(.horizontal, 10)
                        .padding(.vertical, 5)
                        .background(
                            Capsule()
                                .fill(store.disabledReason(for: node.kind) == nil ? Color.green.opacity(0.18) : Color.red.opacity(0.18))
                        )
                }
            } else {
                if let selectedMode = store.selectedModeIndex {
                    Text("Mode \(selectedMode) selected. Use Delete to remove this mode.")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                } else {
                    Text("No selection. Click a gate, a photonic component, or a mode label.")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            RoundedRectangle(cornerRadius: 10)
                .fill(palette.subpanel)
        )
    }

    private func color(for severity: ValidationSeverity) -> Color {
        switch severity {
        case .info:
            return .blue
        case .warning:
            return .orange
        case .error:
            return .red
        }
    }
}

private struct CircuitConfigInspectorView: View {
    @EnvironmentObject private var store: StudioStore
    private var palette: ThemePalette { .resolve(store.theme) }
    private var seedBinding: Binding<String> {
        Binding(
            get: { store.seed },
            set: { newValue in
                store.seed = newValue.filter(\.isNumber)
            }
        )
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            VStack(alignment: .leading, spacing: 6) {
                Text("Scientific Circuit Presets")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                Picker("Scientific Circuit Presets", selection: $store.selectedScientificCircuitPresetID) {
                    ForEach(store.scientificCircuitPresets) { preset in
                        Text(preset.title).tag(preset.id)
                    }
                }
                .pickerStyle(.menu)
                .labelsHidden()

                HStack(spacing: 8) {
                    Button("Load Preset") {
                        store.loadSelectedScientificCircuitPreset()
                    }
                    .buttonStyle(.borderedProminent)

                    if let preset = store.selectedScientificCircuitPreset {
                        Text("Backend: \(preset.recommendedBackend.title)  Seed: \(preset.suggestedSeed)")
                            .font(.caption2.monospacedDigit())
                            .foregroundStyle(.secondary)
                    }
                }

                if let preset = store.selectedScientificCircuitPreset {
                    Text(preset.citation)
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)

                    Text(preset.mappingNote)
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)

                    HStack(spacing: 10) {
                        if let doiURL = URL(string: preset.doiURL) {
                            Link("DOI", destination: doiURL)
                                .font(.caption)
                        }
                        if let sourceURL = URL(string: preset.sourceURL) {
                            Link("Source", destination: sourceURL)
                                .font(.caption)
                        }
                    }
                }
            }

            PhotonicProcessInspectorView()
                .environmentObject(store)

            LabeledRuntimeEnginePicker(title: "Runtime Engine", selection: $store.runtimeEngine)
            if let runtimeEngineUnavailableReason = store.runtimeEngineUnavailableReason {
                Text(runtimeEngineUnavailableReason)
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }

            LabeledPicker(title: "Backend Selector", selection: $store.backend)
            VStack(alignment: .leading, spacing: 4) {
                Text("Seed Control")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                HStack(spacing: 8) {
                    TextField("Seed Control", text: seedBinding)
                        .textFieldStyle(.roundedBorder)
                        .font(.caption.monospaced())
                    Button("Random") {
                        store.seed = String(UInt64.random(in: 1...UInt64.max))
                    }
                    .buttonStyle(.bordered)
                }
            }

            VStack(alignment: .leading, spacing: 4) {
                Text("Cutoff Control")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                Stepper(value: $store.cutoff, in: 1...128) {
                    Text("\(store.cutoff)")
                }
            }

            VStack(alignment: .leading, spacing: 4) {
                Text("Slot Count")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                Stepper(value: $store.slotCount, in: 1...StudioStore.maxSlotCount) {
                    Text("\(store.slotCount)")
                }
            }

            LabeledField(title: "Schema Version", text: $store.schemaVersion)

            VStack(alignment: .leading, spacing: 4) {
                Text("Foundry Profile")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                Picker("Foundry Profile Selector", selection: $store.foundryProfile) {
                    ForEach(store.foundryProfiles, id: \.self) { profile in
                        Text(profile).tag(profile)
                    }
                }
                .pickerStyle(.menu)
                .labelsHidden()
            }

            VStack(alignment: .leading, spacing: 4) {
                Text("KPI Policy")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                Picker("KPI Policy Selector", selection: $store.selectedKPIPolicyID) {
                    ForEach(store.kpiPolicies) { policy in
                        Text("\(policy.name) (v\(policy.version))").tag(policy.id)
                    }
                }
                .pickerStyle(.menu)
                .labelsHidden()

                if let policy = store.selectedKPIPolicy {
                    Text(policy.summary)
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                    Text("Target: \(policy.targetRepresentation)")
                        .font(.caption2.monospaced())
                        .foregroundStyle(.secondary)
                    Text(
                        "Robustness thresholds  success>=\(String(format: "%.3f", policy.thresholds.minSuccessRate))  p95_d_mean<=\(String(format: "%.3e", policy.thresholds.maxMeanPhotonP95Delta))  p95_d_state<=\(String(format: "%.3e", policy.thresholds.maxStateP95Delta))  mismatch<=\(String(format: "%.3f", policy.thresholds.maxMeasurementMismatchRate))"
                    )
                    .font(.caption2.monospacedDigit())
                    .foregroundStyle(.secondary)
                    if policy.thresholds.maxLogicalErrorRate != nil
                        || policy.thresholds.minSuppressionFactor != nil
                        || policy.thresholds.minBreakEvenGain != nil {
                        Text(
                            "QEC thresholds  ler<=\(policy.thresholds.maxLogicalErrorRate.map { String(format: "%.4f", $0) } ?? "n/a")  suppression>=\(policy.thresholds.minSuppressionFactor.map { String(format: "%.3f", $0) } ?? "n/a")  break_even>=\(policy.thresholds.minBreakEvenGain.map { String(format: "%.4f", $0) } ?? "n/a")"
                        )
                        .font(.caption2.monospacedDigit())
                        .foregroundStyle(.secondary)
                    }
                }
            }

            LabeledField(title: "Circuit JSON Path", text: $store.circuitJSONPath)
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            RoundedRectangle(cornerRadius: 10)
                .fill(palette.subpanel)
        )
    }
}

private struct StatusInspectorView: View {
    @EnvironmentObject private var store: StudioStore
    private var palette: ThemePalette { .resolve(store.theme) }
    private var syncStateText: String { store.isDirty ? "local changes" : "synced" }
    private var cleanlinessText: String { store.isDirty ? "dirty" : "clean" }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Status")
                .font(.headline)

            VStack(alignment: .leading, spacing: 4) {
                KeyValueRow(title: "State", value: cleanlinessText)
                KeyValueRow(title: "Autosave", value: "on")
                KeyValueRow(title: "Sync", value: syncStateText)
                KeyValueRow(title: "Workspace", value: store.workspace)
                KeyValueRow(title: "Project", value: store.project)
                KeyValueRow(title: "Environment", value: store.environment.rawValue.uppercased())
                KeyValueRow(title: "Role", value: store.userRole.rawValue)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 7)
            .background(
                RoundedRectangle(cornerRadius: 8)
                    .fill(palette.inputBackground)
                    .overlay(
                        RoundedRectangle(cornerRadius: 8)
                            .stroke(palette.border, lineWidth: 1)
                    )
            )

            if let savedPath = store.lastSavedDocumentPath, !savedPath.isEmpty {
                KeyValueRow(title: "Last Save", value: savedPath)
            }
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            RoundedRectangle(cornerRadius: 10)
                .fill(palette.subpanel)
        )
    }
}

private struct QuantumStateInspectorView: View {
    @EnvironmentObject private var store: StudioStore
    private var palette: ThemePalette { .resolve(store.theme) }

    private var state: QuantumStateSnapshot? {
        store.lastRunResponse?.finalState ?? store.lastTraceResponse?.finalState
    }

    private var backendLabel: String {
        state?.backend ?? store.lastRunResponse?.backend ?? store.lastTraceResponse?.backend ?? "n/a"
    }

    private var representationLabel: String {
        state?.representation ?? "n/a"
    }

    private var measurementCountLabel: String {
        if let measurementCount = store.lastRunResponse?.measurementCount {
            return "\(measurementCount)"
        }
        if let measurementCount = store.lastTraceResponse?.frames?.last?.measurementCount {
            return "\(measurementCount)"
        }
        return "n/a"
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Quantum State")
                .font(.headline)

            PhotonicClickStatisticsView()
                .environmentObject(store)

            if let state {
                VStack(alignment: .leading, spacing: 4) {
                    KeyValueRow(title: "Backend", value: backendLabel)
                    KeyValueRow(title: "Representation", value: representationLabel)
                    KeyValueRow(title: "Modes", value: state.modes.map(String.init) ?? "n/a")
                    KeyValueRow(title: "Cutoff", value: state.cutoff.map(String.init) ?? "n/a")
                    KeyValueRow(title: "Measurements", value: measurementCountLabel)
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 7)
                .background(
                    RoundedRectangle(cornerRadius: 8)
                        .fill(palette.inputBackground)
                        .overlay(
                            RoundedRectangle(cornerRadius: 8)
                                .stroke(palette.border, lineWidth: 1)
                        )
                )

                if let mean = state.mean, !mean.isEmpty {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Mean (q,p)")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.secondary)
                        Text(formattedMeanByMode(mean))
                            .font(.system(.caption, design: .monospaced))
                            .textSelection(.enabled)
                            .padding(8)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(
                                RoundedRectangle(cornerRadius: 8)
                                    .fill(palette.inputBackground)
                                    .overlay(
                                        RoundedRectangle(cornerRadius: 8)
                                            .stroke(palette.border, lineWidth: 1)
                                    )
                            )
                    }
                }

                if let covariance = state.covariance, !covariance.isEmpty {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Covariance")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.secondary)
                        ScrollView(.horizontal, showsIndicators: true) {
                            Text(formattedMatrix(covariance))
                                .font(.system(.caption2, design: .monospaced))
                                .textSelection(.enabled)
                                .padding(8)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        .background(
                            RoundedRectangle(cornerRadius: 8)
                                .fill(palette.inputBackground)
                                .overlay(
                                    RoundedRectangle(cornerRadius: 8)
                                        .stroke(palette.border, lineWidth: 1)
                                )
                        )
                    }
                }

                if let topProbabilities = state.topProbabilities, !topProbabilities.isEmpty {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Top Fock Components")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.secondary)
                        ForEach(topProbabilities) { component in
                            KeyValueRow(
                                title: "n=\(component.n)",
                                value: String(format: "%.6f", component.probability)
                            )
                        }
                        if let probabilities = state.probabilities, !probabilities.isEmpty {
                            KeyValueRow(
                                title: "Total Probability",
                                value: String(format: "%.6f", probabilities.reduce(0.0, +))
                            )
                        }
                    }
                    .padding(.horizontal, 10)
                    .padding(.vertical, 7)
                    .background(
                        RoundedRectangle(cornerRadius: 8)
                            .fill(palette.inputBackground)
                            .overlay(
                                RoundedRectangle(cornerRadius: 8)
                                    .stroke(palette.border, lineWidth: 1)
                            )
                    )
                }
            } else {
                Text("No state snapshot yet. Run the circuit to capture quantum state.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            RoundedRectangle(cornerRadius: 10)
                .fill(palette.subpanel)
        )
    }

    private func formattedMeanByMode(_ mean: [Double]) -> String {
        let modeCount = mean.count / 2
        guard modeCount > 0 else { return "n/a" }

        var lines: [String] = []
        lines.reserveCapacity(modeCount)
        for mode in 0..<modeCount {
            let q = mean[2 * mode]
            let p = mean[2 * mode + 1]
            lines.append("m\(mode): q=\(format(q)) p=\(format(p))")
        }
        return lines.joined(separator: "\n")
    }

    private func formattedMatrix(_ matrix: [[Double]]) -> String {
        matrix
            .map { row in row.map(format).joined(separator: "  ") }
            .joined(separator: "\n")
    }

    private func format(_ value: Double) -> String {
        String(format: "% .5f", value)
    }
}

private enum ProvenanceDetailSheet: String, Identifiable {
    case stateHealth
    case validity
    case bosonicSignoff
    case parity
    case kpi

    var id: String { rawValue }
}

private struct ProvenanceInspectorView: View {
    @EnvironmentObject private var store: StudioStore
    @State private var activeSheet: ProvenanceDetailSheet?
    private var palette: ThemePalette { .resolve(store.theme) }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Provenance Inspector")
                .font(.headline)

            KeyValueRow(
                title: "Foundry Hash",
                value: store.lastRunResponse?.provenance?.foundryProfileHash ?? "n/a"
            )
            KeyValueRow(
                title: "Git SHA",
                value: store.lastRunResponse?.provenance?.gitSHA ?? "n/a"
            )
            KeyValueRow(
                title: "Backend Version",
                value: store.lastRunResponse?.provenance?.backendVersion ?? "n/a"
            )
            if let health = store.stateHealthSummary {
                HStack(spacing: 8) {
                    Text("State Health")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    Spacer()
                    Button {
                        activeSheet = .stateHealth
                    } label: {
                        Text(health.status.title)
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(.white)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 4)
                            .background(
                                Capsule()
                                    .fill(color(for: health.status))
                            )
                    }
                    .buttonStyle(.plain)
                }
                HStack {
                    Text("Physical Validity")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    Spacer()
                    Button(health.validity.title) {
                        activeSheet = .validity
                    }
                    .buttonStyle(.plain)
                    .font(.caption.monospaced())
                }
                KeyValueRow(title: "Numerical Confidence", value: health.confidence.title)
                KeyValueRow(title: "Noise Robustness", value: robustnessLabel(health.robustness))
                HStack {
                    Text("KPI Policy")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    Spacer()
                    Button(health.kpi.status.title) {
                        activeSheet = .kpi
                    }
                    .buttonStyle(.plain)
                    .font(.caption.monospaced())
                }
                Text(health.detail)
                    .font(.caption2.monospacedDigit())
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            if store.isBosonicSignoffRequired {
                HStack(spacing: 8) {
                    Text("Bosonic Signoff")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    Spacer()
                    Button {
                        activeSheet = .bosonicSignoff
                    } label: {
                        Text(store.bosonicSignoffSummary?.status.title ?? "PENDING")
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(.white)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 4)
                            .background(
                                Capsule()
                                    .fill(color(for: store.bosonicSignoffSummary?.status ?? .unavailable))
                            )
                    }
                    .buttonStyle(.plain)
                }
                if let signoff = store.bosonicSignoffSummary {
                    KeyValueRow(
                        title: "Signoff Checks",
                        value: "\(signoff.passedChecks)/\(signoff.requiredChecks)"
                    )
                    Text(signoff.detail)
                        .font(.caption2.monospacedDigit())
                        .foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            if let parity = store.runtimeParitySummary {
                HStack(spacing: 8) {
                    Text("Runtime Parity")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    Spacer()
                    Button {
                        activeSheet = .parity
                    } label: {
                        Text(parity.status.title)
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(.white)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 4)
                            .background(
                                Capsule()
                                    .fill(color(for: parity.status))
                            )
                    }
                    .buttonStyle(.plain)
                }
                KeyValueRow(
                    title: "Compared",
                    value: "\(parity.selectedRuntime.rawValue) (\(parity.selectedBackendVersion)) vs \(parity.referenceRuntime.rawValue) (\(parity.referenceBackendVersion))"
                )
                Text(parity.detail)
                    .font(.caption2.monospacedDigit())
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            KeyValueRow(
                title: "Signature Status",
                value: store.lastRunResponse?.provenance?.foundryProfileHash == nil ? "Pending" : "Verified"
            )
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            RoundedRectangle(cornerRadius: 10)
                .fill(palette.subpanel)
        )
        .sheet(item: $activeSheet) { sheet in
            ProvenanceDetailPopupView(sheet: sheet)
                .environmentObject(store)
                .frame(minWidth: 620, minHeight: 420)
        }
    }

    private func robustnessLabel(_ robustness: StateRobustnessSummary) -> String {
        guard let score = robustness.score else { return robustness.status.title }
        return "\(robustness.status.title) (\(String(format: "%.1f", score)))"
    }

    private func color(for status: RuntimeParityStatus) -> Color {
        switch status {
        case .match:
            return .green
        case .drift:
            return .orange
        case .unmatched:
            return .indigo
        }
    }

    private func color(for status: StateHealthStatus) -> Color {
        switch status {
        case .healthy:
            return .green
        case .review:
            return .orange
        case .invalid:
            return .purple
        case .unavailable:
            return .gray
        }
    }

    private func color(for status: BosonicSignoffStatus) -> Color {
        switch status {
        case .pass:
            return .green
        case .incomplete:
            return .orange
        case .unavailable:
            return .gray
        }
    }
}

private struct ProvenanceDetailPopupView: View {
    @EnvironmentObject private var store: StudioStore
    @Environment(\.dismiss) private var dismiss
    let sheet: ProvenanceDetailSheet
    private var palette: ThemePalette { .resolve(store.theme) }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text(title)
                    .font(.title3.weight(.semibold))
                Spacer()
                Button("Close") { dismiss() }
                    .buttonStyle(.bordered)
            }

            ScrollView {
                VStack(alignment: .leading, spacing: 8) {
                    switch sheet {
                    case .stateHealth:
                        stateHealthContent
                    case .validity:
                        validityContent
                    case .bosonicSignoff:
                        bosonicSignoffContent
                    case .parity:
                        parityContent
                    case .kpi:
                        kpiContent
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .padding(12)
        .background(palette.panel)
    }

    private var title: String {
        switch sheet {
        case .stateHealth:
            return "State Health Details"
        case .validity:
            return "Physical Validity Details"
        case .bosonicSignoff:
            return "Bosonic Signoff Details"
        case .parity:
            return "Runtime Parity Details"
        case .kpi:
            return "KPI Policy Details"
        }
    }

    @ViewBuilder
    private var stateHealthContent: some View {
        if let health = store.stateHealthSummary {
            KeyValueRow(title: "State Health", value: health.status.title)
            KeyValueRow(title: "Physical Validity", value: health.validity.title)
            KeyValueRow(title: "Numerical Confidence", value: health.confidence.title)
            KeyValueRow(title: "Noise Robustness", value: health.robustness.status.title)
            KeyValueRow(title: "KPI Policy", value: "\(health.kpi.policyName) v\(health.kpi.policyVersion)")
            KeyValueRow(title: "KPI Status", value: health.kpi.status.title)
            if let score = health.robustness.score {
                KeyValueRow(title: "Robustness Pass Rate", value: String(format: "%.1f%%", score))
            }
            KeyValueRow(title: "Checks", value: "\(health.checksCompleted)")
            KeyValueRow(title: "Issues", value: "\(health.issueCount)")
            Text("Recommendation: \(health.recommendation)")
                .font(.caption)
            if let rationale = health.successRationale {
                Text("Why successful: \(rationale)")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            Text("Robustness: \(health.robustness.detail)")
                .font(.caption2.monospacedDigit())
                .foregroundStyle(.secondary)
            ForEach(health.robustness.checks) { check in
                PolicyCheckRow(check: check)
            }
            Text("Summary: \(health.detail)")
                .font(.caption2.monospacedDigit())
                .foregroundStyle(.secondary)
        } else {
            Text("No state health data yet. Run the circuit to generate diagnostics.")
                .font(.caption)
                .foregroundStyle(.secondary)
        }
    }

    @ViewBuilder
    private var validityContent: some View {
        if let health = store.stateHealthSummary {
            KeyValueRow(title: "Physical Validity", value: health.validity.title)
            KeyValueRow(title: "Checks", value: "\(health.checksCompleted)")
            KeyValueRow(title: "Errors", value: "\(health.errors.count)")
            KeyValueRow(title: "Warnings", value: "\(health.warnings.count)")

            if !health.errors.isEmpty {
                Text("Errors")
                    .font(.caption.weight(.semibold))
                ForEach(Array(health.errors.prefix(12).enumerated()), id: \.offset) { index, issue in
                    Text("\(index + 1). \(issue)")
                        .font(.caption)
                }
            }
            if !health.warnings.isEmpty {
                Text("Warnings")
                    .font(.caption.weight(.semibold))
                ForEach(Array(health.warnings.prefix(12).enumerated()), id: \.offset) { index, issue in
                    Text("\(index + 1). \(issue)")
                        .font(.caption)
                }
            }
            if health.errors.isEmpty, health.warnings.isEmpty {
                Text("All physical checks passed for this run.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        } else {
            Text("No validity data yet. Run the circuit to evaluate physical checks.")
                .font(.caption)
                .foregroundStyle(.secondary)
        }
    }

    @ViewBuilder
    private var bosonicSignoffContent: some View {
        if let signoff = store.bosonicSignoffSummary {
            KeyValueRow(title: "Status", value: signoff.status.title)
            KeyValueRow(title: "Completed Checks", value: "\(signoff.passedChecks)/\(signoff.requiredChecks)")
            Text("Recommendation: \(signoff.recommendation)")
                .font(.caption)
            Text("Summary: \(signoff.detail)")
                .font(.caption2.monospacedDigit())
                .foregroundStyle(.secondary)

            ForEach(signoff.checks) { check in
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 8) {
                        Image(systemName: check.passed ? "checkmark.circle.fill" : "exclamationmark.triangle.fill")
                            .foregroundStyle(check.passed ? Color.green : Color.orange)
                        Text(check.title)
                            .font(.caption.weight(.semibold))
                        Spacer()
                        Text(check.observed)
                            .font(.caption.monospaced())
                        Text("->")
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                        Text(check.expected)
                            .font(.caption.monospaced())
                    }
                    Text(check.detail)
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                }
                .padding(.vertical, 2)
            }
        } else {
            Text("No bosonic signoff data yet. Run the circuit to evaluate objective signoff checks.")
                .font(.caption)
                .foregroundStyle(.secondary)
        }
    }

    @ViewBuilder
    private var parityContent: some View {
        if let parity = store.runtimeParitySummary {
            KeyValueRow(title: "Status", value: parity.status.title)
            KeyValueRow(
                title: "Compared",
                value: "\(parity.selectedRuntime.rawValue) (\(parity.selectedBackendVersion)) vs \(parity.referenceRuntime.rawValue) (\(parity.referenceBackendVersion))"
            )
            if let meanDelta = parity.meanPhotonDelta {
                KeyValueRow(title: "Delta Mean Photon", value: String(format: "%.8e", meanDelta))
            }
            if let stateDelta = parity.stateDeltaMax {
                KeyValueRow(title: "Delta State Max", value: String(format: "%.8e", stateDelta))
            }
            if let measurementDelta = parity.measurementDelta {
                KeyValueRow(title: "Delta Measurements", value: "\(measurementDelta)")
            }
            Text("Detail: \(parity.detail)")
                .font(.caption2.monospacedDigit())
                .foregroundStyle(.secondary)
            Text("Recommendation: \(parityRecommendation(parity.status))")
                .font(.caption)
        } else {
            Text("No runtime parity data yet. Run the circuit to compare runtimes.")
                .font(.caption)
                .foregroundStyle(.secondary)
        }
    }

    @ViewBuilder
    private var kpiContent: some View {
        if let health = store.stateHealthSummary {
            KeyValueRow(title: "Policy", value: "\(health.kpi.policyName) (\(health.kpi.policyID))")
            KeyValueRow(title: "Version", value: "v\(health.kpi.policyVersion)")
            KeyValueRow(title: "Status", value: health.kpi.status.title)
            Text("Recommendation: \(health.kpi.recommendation)")
                .font(.caption)
            Text("Summary: \(health.kpi.detail)")
                .font(.caption2.monospacedDigit())
                .foregroundStyle(.secondary)
            ForEach(health.kpi.checks) { check in
                PolicyCheckRow(check: check)
            }
            if health.kpi.checks.isEmpty {
                Text("No KPI checks were produced for this run/policy pair.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        } else {
            Text("No KPI data yet. Run the circuit to evaluate policy checks.")
                .font(.caption)
                .foregroundStyle(.secondary)
        }
    }

    private func parityRecommendation(_ status: RuntimeParityStatus) -> String {
        switch status {
        case .match:
            return "Both runtimes agree within strict tolerance. This run is numerically consistent."
        case .drift:
            return "Small drift detected. Validate cutoff/seed configuration and track trends across multiple runs."
        case .unmatched:
            return "Runtimes diverged beyond tolerance. Review backend support, state payload compatibility, and gate-level constraints."
        }
    }
}

private struct PolicyCheckRow: View {
    let check: ThresholdCheckResult

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 8) {
                Text(check.title)
                    .font(.caption)
                Spacer()
                Text(check.passed ? "PASS" : "FAIL")
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(check.passed ? .green : .orange)
            }
            HStack(spacing: 6) {
                Text("value: \(metricText(check.value))")
                Text("\(check.comparator)")
                Text("threshold: \(metricText(check.threshold))")
            }
            .font(.caption2.monospacedDigit())
            .foregroundStyle(.secondary)
            if let note = check.note, !note.isEmpty {
                Text(note)
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, 2)
    }

    private func metricText(_ value: Double?) -> String {
        guard let value, value.isFinite else { return "n/a" }
        return String(format: "%.6e", value)
    }
}

private struct BottomPanelView: View {
    @EnvironmentObject private var store: StudioStore
    private var palette: ThemePalette { .resolve(store.theme) }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Picker("BottomTabs", selection: $store.bottomTab) {
                ForEach(BottomTab.allCases) { tab in
                    Text(tab.title).tag(tab)
                }
            }
            .pickerStyle(.segmented)
            .labelsHidden()
            .frame(maxWidth: 720)

            ZStack {
                switch store.bottomTab {
                case .validationConsole:
                    ValidationConsoleView()
                case .runOutputPanel:
                    RunOutputPanelView()
                case .auditTrailPanel:
                    AuditTrailPanelView()
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
        .padding(12)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(palette.panel)
    }
}

private struct ValidationConsoleView: View {
    @EnvironmentObject private var store: StudioStore
    private var palette: ThemePalette { .resolve(store.theme) }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 6) {
                ForEach(store.validationIssues) { issue in
                    HStack(spacing: 10) {
                        Text(issue.severity.rawValue)
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(color(for: issue.severity))
                            .frame(width: 64, alignment: .leading)
                        Text(issue.code)
                            .font(.caption.monospaced())
                            .frame(width: 170, alignment: .leading)
                        Text(issue.message)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        Text(issue.location)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                    .padding(.vertical, 4)
                    Divider()
                }
            }
            .padding(8)
        }
        .background(
            RoundedRectangle(cornerRadius: 10)
                .fill(palette.subpanel)
        )
    }

    private func color(for severity: ValidationSeverity) -> Color {
        switch severity {
        case .info:
            return .blue
        case .warning:
            return .orange
        case .error:
            return .red
        }
    }
}

private struct RunOutputPanelView: View {
    @EnvironmentObject private var store: StudioStore
    private var palette: ThemePalette { .resolve(store.theme) }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 4) {
                Text("Status: \(store.statusText)")
                    .font(.subheadline.weight(.semibold))
                if let export = store.lastExportPath {
                    Text("Last export: \(export)")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                Divider()
                ForEach(Array(store.runOutput.enumerated()), id: \.offset) { _, line in
                    Text(line)
                        .font(.system(.caption, design: .monospaced))
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            .padding(8)
        }
        .background(
            RoundedRectangle(cornerRadius: 10)
                .fill(palette.subpanel)
        )
    }
}

private struct MetricsPanelView: View {
    @EnvironmentObject private var store: StudioStore

    private var gaussianCount: Int {
        store.nodes.filter { $0.kind.primaryFilter == .gaussian }.count
    }

    private var nonGaussianCount: Int {
        store.nodes.filter { $0.kind.primaryFilter == .nonGaussian }.count
    }

    private var depth: Int {
        (store.nodes.map(\.slot).max() ?? -1) + 1
    }

    var body: some View {
        HStack(spacing: 10) {
            MetricCard(title: "Gate Count", value: "\(store.nodes.count)", subtitle: "Gaussian: \(gaussianCount)  Non-Gaussian: \(nonGaussianCount)")
            MetricCard(title: "Depth", value: "\(depth)", subtitle: "\(store.slotCount) slots")
            MetricCard(title: "Modes", value: "\(store.modeCount)", subtitle: "Active")
            MetricCard(title: "Est. Runtime", value: String(format: "%.2f s", 0.25 + Double(store.nodes.count) * 0.08), subtitle: "\(store.backend.title) backend")
        }
    }
}

private struct ConfidenceBandSeries {
    let lower: [Double]
    let mean: [Double]
    let upper: [Double]
}

private struct AnalysisPanelView: View {
    @EnvironmentObject private var store: StudioStore
    var includeRunOutput: Bool = false
    private var palette: ThemePalette { .resolve(store.theme) }

    private var totalGateCount: Int {
        store.nodes.count
    }

    private var circuitDepth: Int {
        (store.nodes.map(\.slot).max() ?? -1) + 1
    }

    private var frames: [TraceResponse.Frame] {
        store.lastTraceResponse?.frames ?? []
    }

    private var photonSeries: [Double] {
        frames.map(\.meanPhotonNumber)
    }

    private var latencySeries: [Double] {
        frames.map(\.frameLatencyMs)
    }

    private var measurementSeries: [Double] {
        frames.map { Double($0.measurementCount) }
    }

    private var photonDeltaSeries: [Double] {
        guard let first = photonSeries.first else { return [] }
        var deltas: [Double] = [0.0]
        deltas.reserveCapacity(photonSeries.count)
        var previous = first
        for value in photonSeries.dropFirst() {
            deltas.append(value - previous)
            previous = value
        }
        return deltas
    }

    private var cumulativeLatencySeries: [Double] {
        var running = 0.0
        return latencySeries.map { latency in
            running += latency
            return running
        }
    }

    private var qecReport: QECReport? {
        store.lastRunResponse?.qec ?? store.lastTraceResponse?.qec
    }

    private var qecRounds: [QECReportRound] {
        qecReport?.rounds ?? []
    }

    private var qecSyndromeSeries: [Double] {
        qecRounds.compactMap(\.syndromeValue)
    }

    private var qecResidualSeries: [Double] {
        qecRounds.compactMap(\.residual)
    }

    private var isQECProject: Bool {
        store.project.trimmingCharacters(in: .whitespacesAndNewlines).localizedCaseInsensitiveCompare("Quantum Error Correction") == .orderedSame
    }

    private var monteCarloFrameMatrix: [[TraceResponse.Frame]] {
        store.monteCarloTraceResponses.compactMap(\.frames).filter { !$0.isEmpty }
    }

    private var monteCarloFinalPhotonSeries: [Double] {
        store.monteCarloTraceResponses.compactMap { $0.frames?.last?.meanPhotonNumber }
    }

    private var monteCarloTraceTotalSeries: [Double] {
        store.monteCarloTraceResponses.compactMap(\.traceTotalMs)
    }

    private var monteCarloPeakLatencySeries: [Double] {
        store.monteCarloTraceResponses.compactMap { response in
            response.frames?.map(\.frameLatencyMs).max()
        }
    }

    private var photonBand: ConfidenceBandSeries? {
        store.showConfidenceBands ? confidenceBand { $0.meanPhotonNumber } : nil
    }

    private var latencyBand: ConfidenceBandSeries? {
        store.showConfidenceBands ? confidenceBand { $0.frameLatencyMs } : nil
    }

    private var measurementBand: ConfidenceBandSeries? {
        store.showConfidenceBands ? confidenceBand { Double($0.measurementCount) } : nil
    }

    private var gateHistogram: [(String, Int)] {
        let counts = Dictionary(grouping: frames.filter { $0.gateType != "initial" }, by: \.gateType)
            .mapValues(\.count)
        return counts
            .sorted { lhs, rhs in
                if lhs.value == rhs.value {
                    return lhs.key < rhs.key
                }
                return lhs.value > rhs.value
            }
            .prefix(8)
            .map { ($0.key, $0.value) }
    }

    private var monteCarloSummaryText: String? {
        guard !store.monteCarloTraceResponses.isEmpty else { return nil }
        let done = store.monteCarloCompletedSamples
        let total = store.noiseModel.sampleCount
        return "Monte Carlo samples: \(done)/\(total)"
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            NoiseModelPanelView()
                .environmentObject(store)

            if frames.isEmpty {
                Text("Run a circuit to populate analysis graphs.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(10)
                    .background(
                        RoundedRectangle(cornerRadius: 10)
                            .fill(palette.subpanel)
                    )
                qecAnalysisSection()
            } else {
                HStack(spacing: 10) {
                    MetricCard(
                        title: "Total Gates",
                        value: "\(totalGateCount)",
                        subtitle: "Circuit nodes"
                    )
                    MetricCard(
                        title: "Depth",
                        value: "\(circuitDepth)",
                        subtitle: "Slot layers"
                    )
                    MetricCard(
                        title: "Trace Frames",
                        value: "\(frames.count)",
                        subtitle: "Rendered"
                    )
                    MetricCard(
                        title: "Mean Photon",
                        value: String(format: "%.4f", store.lastRunResponse?.meanPhotonNumber ?? photonSeries.last ?? 0.0),
                        subtitle: "Final estimate"
                    )
                    MetricCard(
                        title: "Trace Time",
                        value: String(format: "%.2f ms", store.lastTraceResponse?.traceTotalMs ?? 0.0),
                        subtitle: "Total execution"
                    )
                }

                if let monteCarloSummaryText {
                    Text(monteCarloSummaryText)
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(.secondary)
                }
                qecAnalysisSection()

                SparklineCard(
                    title: "Photon Number vs Frame",
                    values: photonSeries,
                    stroke: .blue,
                    confidenceBand: photonBand,
                    xAxisLabel: "Frame Index",
                    yAxisLabel: "Mean Photon Number"
                )

                SparklineCard(
                    title: "Photon Delta per Frame",
                    values: photonDeltaSeries,
                    stroke: .cyan,
                    confidenceBand: nil,
                    xAxisLabel: "Frame Index",
                    yAxisLabel: "Delta Mean Photon Number"
                )

                SparklineCard(
                    title: "Frame Latency (ms)",
                    values: latencySeries,
                    stroke: .orange,
                    confidenceBand: latencyBand,
                    xAxisLabel: "Frame Index",
                    yAxisLabel: "Latency (ms)"
                )

                SparklineCard(
                    title: "Cumulative Trace Time (ms)",
                    values: cumulativeLatencySeries,
                    stroke: .mint,
                    confidenceBand: nil,
                    xAxisLabel: "Frame Index",
                    yAxisLabel: "Cumulative Time (ms)"
                )

                SparklineCard(
                    title: "Measurement Count Progression",
                    values: measurementSeries,
                    stroke: .purple,
                    confidenceBand: measurementBand,
                    xAxisLabel: "Frame Index",
                    yAxisLabel: "Measurement Count"
                )

                if monteCarloFinalPhotonSeries.count > 1 {
                    SparklineCard(
                        title: "Monte Carlo Final Mean Photon",
                        values: monteCarloFinalPhotonSeries,
                        stroke: .green,
                        confidenceBand: nil,
                        xAxisLabel: "Sample Index",
                        yAxisLabel: "Final Mean Photon"
                    )
                }

                if monteCarloTraceTotalSeries.count > 1 {
                    SparklineCard(
                        title: "Monte Carlo Trace Time (ms)",
                        values: monteCarloTraceTotalSeries,
                        stroke: .red,
                        confidenceBand: nil,
                        xAxisLabel: "Sample Index",
                        yAxisLabel: "Trace Time (ms)"
                    )
                }

                if monteCarloPeakLatencySeries.count > 1 {
                    SparklineCard(
                        title: "Monte Carlo Peak Frame Latency",
                        values: monteCarloPeakLatencySeries,
                        stroke: .indigo,
                        confidenceBand: nil,
                        xAxisLabel: "Sample Index",
                        yAxisLabel: "Peak Latency (ms)"
                    )
                }

                GateHistogramCard(items: gateHistogram)

                if includeRunOutput {
                    RunOutputSummaryCard(lines: store.runOutput, statusText: store.statusText)
                }
            }
        }
        .padding(8)
        .background(
            RoundedRectangle(cornerRadius: 10)
                .fill(palette.subpanel)
        )
    }

    private func confidenceBand(metric: (TraceResponse.Frame) -> Double) -> ConfidenceBandSeries? {
        let matrix = monteCarloFrameMatrix
        guard !matrix.isEmpty else { return nil }
        let frameCount = matrix.map { $0.count }.min() ?? 0
        guard frameCount > 0 else { return nil }

        var lower: [Double] = []
        var mean: [Double] = []
        var upper: [Double] = []
        lower.reserveCapacity(frameCount)
        mean.reserveCapacity(frameCount)
        upper.reserveCapacity(frameCount)

        for frameIndex in 0..<frameCount {
            let ordered = matrix.map { metric($0[frameIndex]) }.sorted()
            guard !ordered.isEmpty else { continue }

            lower.append(percentile(ordered, fraction: 0.05))
            mean.append(ordered.reduce(0.0, +) / Double(ordered.count))
            upper.append(percentile(ordered, fraction: 0.95))
        }

        guard !mean.isEmpty else { return nil }
        return ConfidenceBandSeries(lower: lower, mean: mean, upper: upper)
    }

    private func percentile(_ sortedValues: [Double], fraction: Double) -> Double {
        guard !sortedValues.isEmpty else { return 0.0 }
        let clamped = min(max(fraction, 0.0), 1.0)
        let position = clamped * Double(sortedValues.count - 1)
        let lowerIndex = Int(floor(position))
        let upperIndex = Int(ceil(position))
        if lowerIndex == upperIndex {
            return sortedValues[lowerIndex]
        }
        let weight = position - Double(lowerIndex)
        return sortedValues[lowerIndex] * (1.0 - weight) + sortedValues[upperIndex] * weight
    }

    private func metricText(_ value: Double?) -> String {
        guard let value, value.isFinite else { return "n/a" }
        return String(format: "%.6f", value)
    }

    @ViewBuilder
    private func qecAnalysisSection() -> some View {
        if let qecReport {
            HStack(spacing: 10) {
                MetricCard(
                    title: "QEC Rounds",
                    value: "\(qecReport.roundsExecuted ?? qecRounds.count)",
                    subtitle: "Decoder \(qecReport.decoder ?? "n/a")"
                )
                MetricCard(
                    title: "Logical Error Rate",
                    value: metricText(qecReport.logicalErrorRate),
                    subtitle: "fail \(qecReport.logicalFailCount ?? 0) / pass \(qecReport.logicalPassCount ?? 0)"
                )
                MetricCard(
                    title: "Suppression Factor",
                    value: metricText(qecReport.suppressionFactor),
                    subtitle: "vs physical noise proxy"
                )
                MetricCard(
                    title: "Break-even Gain",
                    value: metricText(qecReport.breakEvenGain),
                    subtitle: (qecReport.breakEvenPass == true) ? "pass" : "review"
                )
            }

            QECSyndromeRoundCard(report: qecReport)
            QECLatticeCheckerCard(report: qecReport)

            if qecSyndromeSeries.count > 1 {
                SparklineCard(
                    title: "QEC Syndrome by Round",
                    values: qecSyndromeSeries,
                    stroke: .pink,
                    confidenceBand: nil,
                    xAxisLabel: "Round Index",
                    yAxisLabel: "Syndrome Value"
                )
            }

            if qecResidualSeries.count > 1 {
                SparklineCard(
                    title: "QEC Residual by Round",
                    values: qecResidualSeries,
                    stroke: .teal,
                    confidenceBand: nil,
                    xAxisLabel: "Round Index",
                    yAxisLabel: "Residual"
                )
            }
        } else if isQECProject {
            VStack(alignment: .leading, spacing: 6) {
                Text("QEC Analysis")
                    .font(.caption.weight(.semibold))
                Text("No QEC payload found for this run. Use a circuit with `gkp_decode_displace` on Gaussian/Hybrid backend, then run again.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            .padding(10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(
                RoundedRectangle(cornerRadius: 10)
                    .fill(palette.subpanel)
            )
        }
    }
}

private struct NoiseModelPanelView: View {
    @EnvironmentObject private var store: StudioStore
    private var palette: ThemePalette { .resolve(store.theme) }

    private var sampleCountBinding: Binding<Int> {
        Binding(
            get: { store.noiseModel.sampleCount },
            set: { store.noiseModel.sampleCount = max(4, min($0, 128)) }
        )
    }

    private var lossSigmaBinding: Binding<Double> {
        Binding(
            get: { store.noiseModel.lossEtaSigma },
            set: { store.noiseModel.lossEtaSigma = min(max($0, 0.0), 0.20) }
        )
    }

    private var thermalSigmaBinding: Binding<Double> {
        Binding(
            get: { store.noiseModel.thermalNoiseSigma },
            set: { store.noiseModel.thermalNoiseSigma = min(max($0, 0.0), 1.0) }
        )
    }

    private var phaseSigmaBinding: Binding<Double> {
        Binding(
            get: { store.noiseModel.phaseSigmaRad },
            set: { store.noiseModel.phaseSigmaRad = min(max($0, 0.0), 0.30) }
        )
    }

    private var displacementSigmaBinding: Binding<Double> {
        Binding(
            get: { store.noiseModel.displacementSigma },
            set: { store.noiseModel.displacementSigma = min(max($0, 0.0), 0.30) }
        )
    }

    private var detectorSummaryText: String {
        guard let profile = store.calibratedNoiseProfile else { return "Detector: n/a" }
        return "Detector  homodyne sigma \(format(profile.detectorModel.homodyneSigma))  heterodyne sigma \(format(profile.detectorModel.heterodyneSigma))"
    }

    private var driftSummaryText: String {
        guard let profile = store.calibratedNoiseProfile else { return "Drift: n/a" }
        return "Drift/sample  deta \(format(profile.driftModel.lossEtaPerSample))  dn_th \(format(profile.driftModel.thermalPerSample))  dtheta \(format(profile.driftModel.phaseRadPerSample))  ddisp \(format(profile.driftModel.displacementPerSample))"
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("Noise Model")
                    .font(.caption.weight(.semibold))
                Spacer()
                Toggle("Calibrated", isOn: $store.useCalibratedNoiseProfile)
                    .toggleStyle(.switch)
                    .disabled(store.calibratedNoiseProfile == nil)
                    .font(.caption)
                Toggle("Bands", isOn: $store.showConfidenceBands)
                    .toggleStyle(.switch)
                    .font(.caption)
                if store.isMonteCarloRunning {
                    ProgressView()
                        .progressViewStyle(.circular)
                        .controlSize(.small)
                }
            }

            HStack(spacing: 8) {
                Button {
                    store.importCalibratedNoiseProfile()
                } label: {
                    Label("Import Tensor", systemImage: "square.and.arrow.down")
                }
                .buttonStyle(.bordered)
                .disabled(store.isMonteCarloRunning)

                Button {
                    store.clearCalibratedNoiseProfile()
                } label: {
                    Label("Clear Tensor", systemImage: "trash")
                }
                .buttonStyle(.bordered)
                .disabled(store.calibratedNoiseProfile == nil || store.isMonteCarloRunning)
            }

            VStack(alignment: .leading, spacing: 2) {
                Text("Profile: \(store.calibratedNoiseProfileDisplayName)")
                    .font(.caption.monospaced())
                Text(store.calibratedNoiseModeCoverageText)
                    .font(.caption2.monospacedDigit())
                    .foregroundStyle(.secondary)
                Text(detectorSummaryText)
                    .font(.caption2.monospacedDigit())
                    .foregroundStyle(.secondary)
                Text(driftSummaryText)
                    .font(.caption2.monospacedDigit())
                    .foregroundStyle(.secondary)
            }

            HStack(spacing: 10) {
                Stepper(value: sampleCountBinding, in: 4...128) {
                    Text("Samples \(store.noiseModel.sampleCount)")
                        .font(.caption.monospacedDigit())
                }
                .frame(maxWidth: 220, alignment: .leading)

                Button("Run Monte Carlo") {
                    Task { await store.runMonteCarloAnalysis() }
                }
                .buttonStyle(.borderedProminent)
                .disabled(store.isMonteCarloRunning)

                Button("Reset") {
                    store.clearMonteCarloResults()
                }
                .buttonStyle(.bordered)
                .disabled(store.isMonteCarloRunning)
            }

            VStack(alignment: .leading, spacing: 6) {
                NoiseSliderRow(
                    title: "Loss eta sigma",
                    value: lossSigmaBinding,
                    range: 0.0...0.20
                )
                NoiseSliderRow(
                    title: "Thermal noise sigma",
                    value: thermalSigmaBinding,
                    range: 0.0...1.0
                )
                NoiseSliderRow(
                    title: "Phase sigma (rad)",
                    value: phaseSigmaBinding,
                    range: 0.0...0.30
                )
                NoiseSliderRow(
                    title: "Displacement sigma",
                    value: displacementSigmaBinding,
                    range: 0.0...0.30
                )
            }
        }
        .padding(10)
        .background(
            RoundedRectangle(cornerRadius: 10)
                .fill(palette.subpanel)
        )
    }

    private func format(_ value: Double) -> String {
        String(format: "%.5f", value)
    }
}

private struct NoiseSliderRow: View {
    let title: String
    @Binding var value: Double
    let range: ClosedRange<Double>

    var body: some View {
        HStack(spacing: 8) {
            Text(title)
                .font(.caption)
                .frame(width: 170, alignment: .leading)
            Slider(value: $value, in: range)
            Text(String(format: "%.4f", value))
                .font(.caption.monospacedDigit())
                .frame(width: 62, alignment: .trailing)
        }
    }
}

private struct AnalysisPopupWindowView: View {
    @EnvironmentObject private var store: StudioStore
    @Environment(\.dismiss) private var dismiss
    private var palette: ThemePalette { .resolve(store.theme) }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Run Analysis")
                        .font(.title3.weight(.semibold))
                    Text("Merged metrics, traces, and run output")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                Spacer()
                Button("Close") { dismiss() }
                    .buttonStyle(.bordered)
            }

            ScrollView {
                AnalysisPanelView(includeRunOutput: true)
                    .environmentObject(store)
                    .padding(.trailing, 2)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(palette.panel)
        }
        .padding(12)
        .background(palette.panel)
    }
}

private struct SparklineCard: View {
    @EnvironmentObject private var store: StudioStore
    let title: String
    let values: [Double]
    let stroke: Color
    let confidenceBand: ConfidenceBandSeries?
    let xAxisLabel: String
    let yAxisLabel: String
    private var palette: ThemePalette { .resolve(store.theme) }
    private let chartHeight: CGFloat = 120
    private let yScaleWidth: CGFloat = 84

    private var plotCount: Int {
        guard let confidenceBand else { return values.count }
        return min(values.count, confidenceBand.lower.count, confidenceBand.mean.count, confidenceBand.upper.count)
    }

    private var plottedValues: [Double] {
        Array(values.prefix(plotCount))
    }

    private var plottedBand: ConfidenceBandSeries? {
        guard let confidenceBand else { return nil }
        return ConfidenceBandSeries(
            lower: Array(confidenceBand.lower.prefix(plotCount)),
            mean: Array(confidenceBand.mean.prefix(plotCount)),
            upper: Array(confidenceBand.upper.prefix(plotCount))
        )
    }

    private var stats: (min: Double, max: Double) {
        guard let first = plottedValues.first else { return (0, 0) }
        var minValue = first
        var maxValue = first
        for value in plottedValues.dropFirst() {
            minValue = min(minValue, value)
            maxValue = max(maxValue, value)
        }
        return (minValue, maxValue)
    }

    private var chartMinMax: (min: Double, max: Double) {
        var chartMin = stats.min
        var chartMax = stats.max
        if let plottedBand {
            for value in plottedBand.lower {
                chartMin = min(chartMin, value)
                chartMax = max(chartMax, value)
            }
            for value in plottedBand.upper {
                chartMin = min(chartMin, value)
                chartMax = max(chartMax, value)
            }
        }
        return (chartMin, chartMax)
    }

    private var yScaleValues: [Double] {
        if plottedValues.isEmpty {
            return [1.0, 0.5, 0.0]
        }

        if abs(chartMinMax.max - chartMinMax.min) < 1e-9 {
            let delta = max(abs(chartMinMax.max) * 0.1, 0.1)
            return [chartMinMax.max + delta, chartMinMax.max, chartMinMax.max - delta]
        }

        let midpoint = (chartMinMax.max + chartMinMax.min) * 0.5
        return [chartMinMax.max, midpoint, chartMinMax.min]
    }

    private var xScaleIndices: [Int] {
        let last = max(plotCount - 1, 0)
        return [0, last / 2, last]
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text(title)
                    .font(.caption.weight(.semibold))
                Spacer()
                Text("min \(format(stats.min))  max \(format(stats.max))")
                    .font(.caption2.monospacedDigit())
                    .foregroundStyle(.secondary)
            }

            HStack(alignment: .top, spacing: 8) {
                VStack(alignment: .trailing, spacing: 4) {
                    Text(yAxisLabel)
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity, alignment: .trailing)

                    VStack(alignment: .trailing) {
                        Text(format(yScaleValues[0]))
                        Spacer(minLength: 0)
                        Text(format(yScaleValues[1]))
                        Spacer(minLength: 0)
                        Text(format(yScaleValues[2]))
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .trailing)
                }
                .font(.caption2.monospacedDigit())
                .foregroundStyle(.secondary)
                .frame(width: yScaleWidth, height: chartHeight, alignment: .trailing)

                VStack(alignment: .leading, spacing: 4) {
                    Sparkline(
                        values: plottedValues,
                        stroke: stroke,
                        yScaleValues: yScaleValues,
                        xScaleIndices: xScaleIndices,
                        confidenceBand: plottedBand
                    )
                        .frame(height: chartHeight)
                        .background(
                            RoundedRectangle(cornerRadius: 8)
                                .fill(palette.inputBackground)
                                .overlay(
                                    RoundedRectangle(cornerRadius: 8)
                                        .stroke(palette.border, lineWidth: 1)
                                )
                        )

                    HStack(spacing: 0) {
                        Text("\(xScaleIndices[0])")
                        Spacer(minLength: 0)
                        Text("\(xScaleIndices[1])")
                        Spacer(minLength: 0)
                        Text("\(xScaleIndices[2])")
                    }
                    .font(.caption2.monospacedDigit())
                    .foregroundStyle(.secondary)
                    .padding(.horizontal, 2)

                    Text(xAxisLabel)
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                }
                .frame(maxWidth: .infinity)
            }
        }
        .padding(10)
        .background(
            RoundedRectangle(cornerRadius: 10)
                .fill(palette.subpanel)
        )
    }

    private func format(_ value: Double) -> String {
        String(format: "%.4f", value)
    }
}

private struct Sparkline: View {
    let values: [Double]
    let stroke: Color
    let yScaleValues: [Double]
    let xScaleIndices: [Int]
    let confidenceBand: ConfidenceBandSeries?

    var body: some View {
        GeometryReader { _ in
            Canvas { context, size in
                guard !values.isEmpty else { return }
                let bandLower = confidenceBand?.lower ?? []
                let bandUpper = confidenceBand?.upper ?? []
                let minValue = min(values.min() ?? 0, bandLower.min() ?? (values.min() ?? 0))
                let maxValue = max(values.max() ?? 0, bandUpper.max() ?? (values.max() ?? 0))
                let yRange = max(maxValue - minValue, 1e-9)
                let xStep = values.count > 1 ? size.width / CGFloat(values.count - 1) : 0

                func yPosition(for value: Double) -> CGFloat {
                    let normalized = (value - minValue) / yRange
                    return size.height - CGFloat(normalized) * size.height
                }

                for yScale in yScaleValues {
                    let y = yPosition(for: yScale)
                    var gridPath = Path()
                    gridPath.move(to: CGPoint(x: 0, y: y))
                    gridPath.addLine(to: CGPoint(x: size.width, y: y))
                    context.stroke(
                        gridPath,
                        with: .color(.secondary.opacity(0.20)),
                        style: StrokeStyle(lineWidth: 1)
                    )
                }

                for xScale in xScaleIndices {
                    let x = CGFloat(xScale) * xStep
                    var gridPath = Path()
                    gridPath.move(to: CGPoint(x: x, y: 0))
                    gridPath.addLine(to: CGPoint(x: x, y: size.height))
                    context.stroke(
                        gridPath,
                        with: .color(.secondary.opacity(0.16)),
                        style: StrokeStyle(lineWidth: 1)
                    )
                }

                if let confidenceBand,
                   confidenceBand.lower.count == values.count,
                   confidenceBand.upper.count == values.count {
                    var bandPath = Path()
                    bandPath.move(to: CGPoint(x: 0, y: yPosition(for: confidenceBand.upper[0])))
                    for idx in confidenceBand.upper.indices.dropFirst() {
                        bandPath.addLine(to: CGPoint(x: CGFloat(idx) * xStep, y: yPosition(for: confidenceBand.upper[idx])))
                    }
                    for idx in confidenceBand.lower.indices.reversed() {
                        bandPath.addLine(to: CGPoint(x: CGFloat(idx) * xStep, y: yPosition(for: confidenceBand.lower[idx])))
                    }
                    bandPath.closeSubpath()

                    context.fill(
                        bandPath,
                        with: .color(stroke.opacity(0.16))
                    )

                    if confidenceBand.mean.count == values.count {
                        var meanPath = Path()
                        meanPath.move(to: CGPoint(x: 0, y: yPosition(for: confidenceBand.mean[0])))
                        for idx in confidenceBand.mean.indices.dropFirst() {
                            meanPath.addLine(to: CGPoint(x: CGFloat(idx) * xStep, y: yPosition(for: confidenceBand.mean[idx])))
                        }
                        context.stroke(
                            meanPath,
                            with: .color(stroke.opacity(0.55)),
                            style: StrokeStyle(lineWidth: 1, lineCap: .round, lineJoin: .round, dash: [4, 3])
                        )
                    }
                }

                var path = Path()
                path.move(to: CGPoint(x: 0, y: yPosition(for: values[0])))
                for idx in values.indices.dropFirst() {
                    path.addLine(to: CGPoint(x: CGFloat(idx) * xStep, y: yPosition(for: values[idx])))
                }

                context.stroke(
                    path,
                    with: .color(stroke),
                    style: StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round)
                )

                if let last = values.last {
                    let center = CGPoint(x: size.width, y: yPosition(for: last))
                    let markerRect = CGRect(x: center.x - 3, y: center.y - 3, width: 6, height: 6)
                    context.fill(Path(ellipseIn: markerRect), with: .color(stroke))
                }
            }
        }
    }
}

private struct QECSyndromeRoundCard: View {
    @EnvironmentObject private var store: StudioStore
    let report: QECReport
    private var palette: ThemePalette { .resolve(store.theme) }

    private var rounds: [QECReportRound] {
        report.rounds ?? []
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("QEC Syndrome Log")
                .font(.caption.weight(.semibold))
            Text("X-axis: Round Index   Y-axis: Syndrome Value")
                .font(.caption2)
                .foregroundStyle(.secondary)

            if rounds.isEmpty {
                Text("No syndrome rounds available in this run.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            } else {
                HStack(spacing: 8) {
                    Text("Round")
                        .frame(width: 48, alignment: .leading)
                    Text("Syndrome")
                        .frame(width: 108, alignment: .trailing)
                    Text("Residual")
                        .frame(width: 108, alignment: .trailing)
                    Text("Lattice")
                        .frame(width: 72, alignment: .trailing)
                    Text("LER")
                        .frame(width: 70, alignment: .trailing)
                    Text("Status")
                        .frame(width: 56, alignment: .trailing)
                }
                .font(.caption2.weight(.semibold))
                .foregroundStyle(.secondary)

                ForEach(Array(rounds.enumerated()), id: \.offset) { index, round in
                    HStack(spacing: 8) {
                        Text("r\(round.round ?? (index + 1))")
                            .frame(width: 48, alignment: .leading)
                        Text(metricText(round.syndromeValue))
                            .frame(width: 108, alignment: .trailing)
                        Text(metricText(round.residual))
                            .frame(width: 108, alignment: .trailing)
                        Text("\(round.nearestLatticeIndex ?? 0)")
                            .frame(width: 72, alignment: .trailing)
                        Text(metricText(cumulativeLER(at: index)))
                            .frame(width: 70, alignment: .trailing)
                        Text((round.logicalPass == true) ? "PASS" : "FAIL")
                            .frame(width: 56, alignment: .trailing)
                            .foregroundStyle((round.logicalPass == true) ? Color.green : Color.orange)
                    }
                    .font(.caption2.monospacedDigit())
                }
            }
        }
        .padding(10)
        .background(
            RoundedRectangle(cornerRadius: 10)
                .fill(palette.subpanel)
        )
    }

    private func cumulativeLER(at index: Int) -> Double? {
        guard index >= 0, index < rounds.count else { return nil }
        var failCount = 0
        var observed = 0
        for offset in 0...index {
            guard let logicalPass = rounds[offset].logicalPass else { continue }
            observed += 1
            if !logicalPass {
                failCount += 1
            }
        }
        guard observed > 0 else { return nil }
        return Double(failCount) / Double(observed)
    }

    private func metricText(_ value: Double?) -> String {
        guard let value, value.isFinite else { return "n/a" }
        return String(format: "%.5f", value)
    }
}

private struct QECLatticeCheckerCard: View {
    @EnvironmentObject private var store: StudioStore
    let report: QECReport
    private var palette: ThemePalette { .resolve(store.theme) }

    private struct Point: Identifiable {
        let id: Int
        let round: Int
        let syndrome: Double
        let target: Double
        let spacing: Double
        let pass: Bool
    }

    private var points: [Point] {
        let rounds = report.rounds ?? []
        var extracted: [Point] = []
        extracted.reserveCapacity(rounds.count)
        for (index, round) in rounds.enumerated() {
            guard let syndrome = round.syndromeValue, syndrome.isFinite else { continue }
            guard let spacing = round.latticeSpacing, spacing.isFinite, spacing > 0 else { continue }
            guard let targetIndex = round.targetLatticeIndex else { continue }
            let logicalPass = round.logicalPass ?? false
            extracted.append(
                Point(
                    id: index,
                    round: round.round ?? (index + 1),
                    syndrome: syndrome,
                    target: Double(targetIndex) * spacing,
                    spacing: spacing,
                    pass: logicalPass
                )
            )
        }
        return extracted.sorted { $0.round < $1.round }
    }

    private var baseSpacing: Double? {
        points.first?.spacing
    }

    private var baseTarget: Double? {
        points.first?.target
    }

    private var domain: (min: Double, max: Double)? {
        guard !points.isEmpty else { return nil }
        let values = points.map(\.syndrome) + points.map(\.target)
        guard let minValue = values.min(), let maxValue = values.max() else { return nil }
        let spacing = baseSpacing ?? 1.0
        let span = maxValue - minValue
        let padding = max(0.2, max(0.6 * spacing, 0.12 * span))
        return (minValue - padding, maxValue + padding)
    }

    private var latticeCenters: [Double] {
        guard let spacing = baseSpacing, let domain else { return [] }
        let minIndex = Int(floor(domain.min / spacing))
        let maxIndex = Int(ceil(domain.max / spacing))
        guard minIndex <= maxIndex else { return [] }
        let clampedMin = max(minIndex, -128)
        let clampedMax = min(maxIndex, 128)
        if clampedMin > clampedMax { return [] }
        return (clampedMin...clampedMax).map { Double($0) * spacing }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("QEC Lattice Checker")
                .font(.caption.weight(.semibold))
            Text("X-axis: Lattice Coordinate   Y-axis: Round Index")
                .font(.caption2)
                .foregroundStyle(.secondary)

            if points.isEmpty {
                Text("Load and run a QEC circuit to visualize lattice/syndrome positions.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            } else {
                GeometryReader { proxy in
                    Canvas { context, size in
                        guard let domain else { return }
                        let width = max(size.width, 1)
                        let top: CGFloat = 8
                        let bottom: CGFloat = size.height - 8
                        let height = max(bottom - top, 1)
                        let scale = max(domain.max - domain.min, 1e-9)

                        func x(_ value: Double) -> CGFloat {
                            CGFloat((value - domain.min) / scale) * width
                        }

                        func y(_ index: Int) -> CGFloat {
                            if points.count <= 1 { return top + (height / 2) }
                            return top + (CGFloat(index) * height / CGFloat(points.count - 1))
                        }

                        if let spacing = baseSpacing, let target = baseTarget {
                            let threshold = 0.25 * spacing
                            let left = x(target - threshold)
                            let right = x(target + threshold)
                            let rect = CGRect(
                                x: min(left, right),
                                y: top,
                                width: abs(right - left),
                                height: height
                            )
                            context.fill(Path(rect), with: .color(Color.green.opacity(0.10)))
                        }

                        for center in latticeCenters {
                            var line = Path()
                            let xPos = x(center)
                            line.move(to: CGPoint(x: xPos, y: top))
                            line.addLine(to: CGPoint(x: xPos, y: bottom))
                            context.stroke(
                                line,
                                with: .color(Color.secondary.opacity(0.35)),
                                style: StrokeStyle(lineWidth: 1)
                            )
                        }

                        if let target = baseTarget {
                            var targetLine = Path()
                            let xPos = x(target)
                            targetLine.move(to: CGPoint(x: xPos, y: top))
                            targetLine.addLine(to: CGPoint(x: xPos, y: bottom))
                            context.stroke(
                                targetLine,
                                with: .color(Color.blue.opacity(0.85)),
                                style: StrokeStyle(lineWidth: 2)
                            )
                        }

                        if let first = points.first {
                            var trajectory = Path()
                            trajectory.move(to: CGPoint(x: x(first.syndrome), y: y(0)))
                            for (index, point) in points.enumerated().dropFirst() {
                                trajectory.addLine(to: CGPoint(x: x(point.syndrome), y: y(index)))
                            }
                            context.stroke(
                                trajectory,
                                with: .color(Color.pink.opacity(0.75)),
                                style: StrokeStyle(lineWidth: 1.8, lineCap: .round, lineJoin: .round)
                            )
                        }

                        for (index, point) in points.enumerated() {
                            let center = CGPoint(x: x(point.syndrome), y: y(index))
                            let marker = CGRect(x: center.x - 3.0, y: center.y - 3.0, width: 6.0, height: 6.0)
                            context.fill(
                                Path(ellipseIn: marker),
                                with: .color(point.pass ? Color.green : Color.orange)
                            )
                        }
                    }
                }
                .frame(height: 165)
                .background(
                    RoundedRectangle(cornerRadius: 8)
                        .fill(palette.inputBackground)
                        .overlay(
                            RoundedRectangle(cornerRadius: 8)
                                .stroke(palette.border, lineWidth: 1)
                        )
                )

                HStack(spacing: 12) {
                    Text("target=\(metricText(baseTarget))")
                    Text("spacing=\(metricText(baseSpacing))")
                    if let domain {
                        Text("domain=[\(metricText(domain.min)), \(metricText(domain.max))]")
                    }
                }
                .font(.caption2.monospacedDigit())
                .foregroundStyle(.secondary)
            }
        }
        .padding(10)
        .background(
            RoundedRectangle(cornerRadius: 10)
                .fill(palette.subpanel)
        )
    }

    private func metricText(_ value: Double?) -> String {
        guard let value, value.isFinite else { return "n/a" }
        return String(format: "%.5f", value)
    }
}

private struct GateHistogramCard: View {
    @EnvironmentObject private var store: StudioStore
    let items: [(String, Int)]
    private var palette: ThemePalette { .resolve(store.theme) }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Gate Frequency")
                .font(.caption.weight(.semibold))
            Text("X-axis: Gate Type   Y-axis: Frequency")
                .font(.caption2)
                .foregroundStyle(.secondary)
            if items.isEmpty {
                Text("No gate frames available.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            } else {
                let maxCount = items.map { $0.1 }.max() ?? 1
                ForEach(items, id: \.0) { gateType, count in
                    HStack(spacing: 8) {
                        Text(gateType)
                            .font(.caption.monospaced())
                            .frame(width: 120, alignment: .leading)
                        GeometryReader { proxy in
                            let width = proxy.size.width * CGFloat(count) / CGFloat(maxCount)
                            RoundedRectangle(cornerRadius: 4)
                                .fill(Color.cyan.opacity(0.75))
                                .frame(width: max(2, width), height: 12, alignment: .leading)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        .frame(height: 12)
                        Text("\(count)")
                            .font(.caption.monospacedDigit())
                            .frame(width: 36, alignment: .trailing)
                    }
                    .frame(height: 16)
                }
            }
        }
        .padding(10)
        .background(
            RoundedRectangle(cornerRadius: 10)
                .fill(palette.subpanel)
        )
    }
}

private struct RunOutputSummaryCard: View {
    @EnvironmentObject private var store: StudioStore
    let lines: [String]
    let statusText: String
    private var palette: ThemePalette { .resolve(store.theme) }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Run Output")
                .font(.caption.weight(.semibold))
            Text("Status: \(statusText)")
                .font(.caption)
                .foregroundStyle(.secondary)

            VStack(alignment: .leading, spacing: 4) {
                ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
                    Text(line)
                        .font(.system(.caption, design: .monospaced))
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            .padding(8)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(
                RoundedRectangle(cornerRadius: 8)
                    .fill(palette.inputBackground)
                    .overlay(
                        RoundedRectangle(cornerRadius: 8)
                            .stroke(palette.border, lineWidth: 1)
                    )
            )
        }
        .padding(10)
        .background(
            RoundedRectangle(cornerRadius: 10)
                .fill(palette.subpanel)
        )
    }
}

private struct MetricCard: View {
    @EnvironmentObject private var store: StudioStore
    let title: String
    let value: String
    let subtitle: String
    private var palette: ThemePalette { .resolve(store.theme) }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title)
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
            Text(value)
                .font(.title2.weight(.bold))
            Text(subtitle)
                .font(.caption)
                .foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(10)
        .background(
            RoundedRectangle(cornerRadius: 10)
                .fill(palette.subpanel)
        )
    }
}

private struct AuditTrailPanelView: View {
    @EnvironmentObject private var store: StudioStore
    private var palette: ThemePalette { .resolve(store.theme) }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 4) {
                ForEach(Array(store.auditTrail.enumerated().reversed()), id: \.offset) { _, line in
                    Text(line)
                        .font(.system(.caption, design: .monospaced))
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            .padding(8)
        }
        .background(
            RoundedRectangle(cornerRadius: 10)
                .fill(palette.subpanel)
        )
    }
}

private struct CardSection<Content: View>: View {
    @EnvironmentObject private var store: StudioStore
    var title: String? = nil
    @ViewBuilder var content: Content
    private var palette: ThemePalette { .resolve(store.theme) }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let title {
                Text(title)
                    .font(.title3.weight(.semibold))
            }
            content
        }
        .padding(10)
        .frame(maxHeight: .infinity, alignment: .top)
        .background(
            RoundedRectangle(cornerRadius: 12)
                .fill(palette.panel)
                .overlay(
                    RoundedRectangle(cornerRadius: 12)
                        .stroke(palette.border, lineWidth: 1)
                )
                .shadow(color: Color.black.opacity(0.04), radius: 6, x: 0, y: 2)
        )
        .padding(8)
    }
}

private struct LabeledContentBlock<Content: View>: View {
    let title: String
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title)
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
                .lineLimit(1)
            content
        }
    }
}

struct KeyValueRow: View {
    let title: String
    let value: String

    var body: some View {
        HStack {
            Text(title)
                .foregroundStyle(.secondary)
            Spacer()
            Text(value)
                .font(.caption.monospaced())
                .lineLimit(1)
                .truncationMode(.middle)
        }
        .font(.caption)
    }
}

private struct LabeledField: View {
    let title: String
    @Binding var text: String

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title)
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
            TextField(title, text: $text)
                .textFieldStyle(.roundedBorder)
                .font(.caption)
        }
    }
}

private struct LabeledPicker: View {
    let title: String
    @Binding var selection: BackendSelection

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title)
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
            Picker(title, selection: $selection) {
                ForEach(BackendSelection.allCases) { backend in
                    Text(backend.title).tag(backend)
                }
            }
            .pickerStyle(.segmented)
            .labelsHidden()
        }
    }
}

private struct LabeledRuntimeEnginePicker: View {
    let title: String
    @Binding var selection: RuntimeEngineSelection

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title)
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
            Picker(title, selection: $selection) {
                ForEach(RuntimeEngineSelection.allCases) { runtimeEngine in
                    Text(runtimeEngine.title).tag(runtimeEngine)
                }
            }
            .pickerStyle(.segmented)
            .labelsHidden()
        }
    }
}

struct NumericParameterEditor: View {
    let title: String
    @Binding var value: Double
    let suggestedRange: ClosedRange<Double>?

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title)
                .font(.caption)
            HStack(spacing: 8) {
                TextField(
                    title,
                    value: $value,
                    format: .number.precision(.fractionLength(0...6))
                )
                .textFieldStyle(.roundedBorder)
                .font(.caption.monospaced())
                .frame(width: 120)

                if let suggestedRange {
                    Slider(value: $value, in: suggestedRange)
                }
            }
            if let suggestedRange {
                Text("Suggested range: \(format(suggestedRange.lowerBound)) ... \(format(suggestedRange.upperBound))")
                    .font(.caption2.monospacedDigit())
                    .foregroundStyle(.secondary)
            } else {
                Text(format(value))
                    .font(.caption2.monospacedDigit())
                    .foregroundStyle(.secondary)
            }
        }
    }

    private func format(_ value: Double) -> String {
        String(format: "%.6f", value)
    }
}
