import Foundation
import AppKit
import SwiftUI

@MainActor
enum CircuitReportPDFRenderer {
    static func render(
        nodes: [CircuitNode],
        modeCount: Int,
        slotCount: Int,
        metadata: [String: String]
    ) -> Data {
        let safeModeCount = max(modeCount, 1)
        let safeSlotCount = max(slotCount, 1)
        let layout = CircuitReportLayout()
        let canvasWidth = layout.canvasWidth(slotCount: safeSlotCount)
        let canvasHeight = layout.canvasHeight(modeCount: safeModeCount)
        let componentLines = componentLineItems(nodes: nodes)
        let componentHeight = min(280, CGFloat(max(componentLines.count, 1)) * 18 + 54)
        let reportWidth = max(980, canvasWidth + 56)
        let reportHeight = 222 + canvasHeight + componentHeight

        let reportView = CircuitReportPDFView(
            nodes: nodes,
            modeCount: safeModeCount,
            slotCount: safeSlotCount,
            metadata: metadata,
            layout: layout,
            canvasWidth: canvasWidth,
            canvasHeight: canvasHeight,
            componentLines: componentLines
        )
        .frame(width: reportWidth, height: reportHeight, alignment: .topLeading)
        .background(Color.white)

        let hostingView = NSHostingView(rootView: reportView)
        hostingView.frame = NSRect(x: 0, y: 0, width: reportWidth, height: reportHeight)
        hostingView.layoutSubtreeIfNeeded()
        return hostingView.dataWithPDF(inside: hostingView.bounds)
    }

    private static func componentLineItems(nodes: [CircuitNode]) -> [String] {
        let sortedNodes = nodes.sorted {
            if $0.slot == $1.slot { return $0.mode < $1.mode }
            return $0.slot < $1.slot
        }

        guard !sortedNodes.isEmpty else {
            return ["(empty)"]
        }

        return sortedNodes.map { node in
            let paramAText = String(format: "%.3f", node.paramA)
            let paramBText = String(format: "%.3f", node.paramB)
            return "t\(node.slot)  m\(node.mode)  \(node.kind.rawValue)  a=\(paramAText)  b=\(paramBText)"
        }
    }
}

private struct CircuitReportLayout {
    let laneLabelWidth: CGFloat = 110
    let slotWidth: CGFloat = 140
    let slotHeight: CGFloat = 68
    let rowSpacing: CGFloat = 10
    let columnSpacing: CGFloat = 8
    let canvasPadding: CGFloat = 10
    let timelineHeaderHeight: CGFloat = 24

    func canvasWidth(slotCount: Int) -> CGFloat {
        let safeSlotCount = max(slotCount, 1)
        return canvasPadding * 2
            + laneLabelWidth
            + columnSpacing
            + CGFloat(safeSlotCount) * slotWidth
            + CGFloat(max(safeSlotCount - 1, 0)) * columnSpacing
    }

    func canvasHeight(modeCount: Int) -> CGFloat {
        let safeModeCount = max(modeCount, 1)
        return canvasPadding * 2
            + timelineHeaderHeight
            + CGFloat(safeModeCount) * slotHeight
            + CGFloat(max(safeModeCount - 1, 0)) * rowSpacing
    }
}

private struct CircuitReportPDFView: View {
    let nodes: [CircuitNode]
    let modeCount: Int
    let slotCount: Int
    let metadata: [String: String]
    let layout: CircuitReportLayout
    let canvasWidth: CGFloat
    let canvasHeight: CGFloat
    let componentLines: [String]

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("SchroSIM Circuit Report")
                .font(.system(size: 28, weight: .semibold))

            HStack(alignment: .top, spacing: 36) {
                VStack(alignment: .leading, spacing: 4) {
                    metadataLine("workspace", metadata["workspace"] ?? "n/a")
                    metadataLine("project", metadata["project"] ?? "n/a")
                    metadataLine("backend", metadata["backend"] ?? "hybrid")
                    metadataLine("foundry_profile", metadata["foundry_profile"] ?? "n/a")
                }
                VStack(alignment: .leading, spacing: 4) {
                    metadataLine("seed", metadata["seed"] ?? "n/a")
                    metadataLine("cutoff", metadata["cutoff"] ?? "n/a")
                    metadataLine("modes", "\(modeCount)")
                    metadataLine("slots", "\(slotCount)")
                }
                Spacer(minLength: 0)
            }

            CircuitReportCanvasView(
                nodes: nodes,
                modeCount: modeCount,
                slotCount: slotCount,
                layout: layout
            )
            .frame(width: canvasWidth, height: canvasHeight, alignment: .topLeading)

            VStack(alignment: .leading, spacing: 4) {
                Text("Placed Components (slot, mode, kind, params):")
                    .font(.system(size: 13, weight: .semibold, design: .monospaced))

                ForEach(Array(componentLines.enumerated()), id: \.offset) { item in
                    Text(item.element)
                        .font(.system(size: 12, weight: .regular, design: .monospaced))
                        .foregroundStyle(.primary)
                }
            }
        }
        .padding(24)
    }

    private func metadataLine(_ key: String, _ value: String) -> some View {
        Text("\(key): \(value)")
            .font(.system(size: 13, weight: .regular, design: .monospaced))
            .foregroundStyle(.primary)
    }
}

private struct CircuitReportCanvasView: View {
    let nodes: [CircuitNode]
    let modeCount: Int
    let slotCount: Int
    let layout: CircuitReportLayout

    var body: some View {
        ZStack(alignment: .topLeading) {
            RoundedRectangle(cornerRadius: 10)
                .fill(Color(red: 0.965, green: 0.972, blue: 0.985))
                .overlay(
                    RoundedRectangle(cornerRadius: 10)
                        .stroke(Color.black.opacity(0.10), lineWidth: 1)
                )

            CircuitReportTimelineView(
                slotCount: slotCount,
                layout: layout
            )
            .allowsHitTesting(false)

            CircuitReportConnectorOverlayView(
                modeCount: modeCount,
                slotCount: slotCount,
                nodes: nodes,
                layout: layout
            )
            .allowsHitTesting(false)

            VStack(alignment: .leading, spacing: layout.rowSpacing) {
                ForEach(0..<modeCount, id: \.self) { mode in
                    HStack(alignment: .center, spacing: layout.columnSpacing) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Mode \(mode)")
                                .font(.system(size: 14, weight: .semibold))
                            Text("|0>")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                        .padding(.horizontal, 6)
                        .padding(.vertical, 6)
                        .frame(width: layout.laneLabelWidth, alignment: .leading)

                        ForEach(0..<slotCount, id: \.self) { slot in
                            CircuitReportSlotCellView(
                                node: nodeAt(mode: mode, slot: slot),
                                size: CGSize(width: layout.slotWidth, height: layout.slotHeight)
                            )
                        }
                    }
                }
            }
            .padding(.top, layout.canvasPadding + layout.timelineHeaderHeight)
            .padding(.leading, layout.canvasPadding)
        }
    }

    private func nodeAt(mode: Int, slot: Int) -> CircuitNode? {
        nodes.first { $0.mode == mode && $0.slot == slot }
    }
}

private struct CircuitReportSlotCellView: View {
    let node: CircuitNode?
    let size: CGSize

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            if let node {
                HStack(spacing: 8) {
                    Image(systemName: node.kind.systemIcon)
                        .font(.caption.weight(.semibold))
                        .frame(width: 18)
                    Text(node.kind.displayName)
                        .font(.system(size: 12, weight: .semibold))
                        .lineLimit(1)
                }

                Text(node.subtitle)
                    .font(.system(size: 11, weight: .regular))
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            } else {
                VStack(spacing: 2) {
                    Text("Drop")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(.blue)
                    Text("+")
                        .font(.system(size: 16, weight: .bold))
                        .foregroundStyle(.blue)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .padding(8)
        .frame(width: size.width, height: size.height, alignment: .leading)
        .background(
            RoundedRectangle(cornerRadius: 8)
                .fill(node == nil ? Color.white.opacity(0.65) : Color.white)
                .overlay(
                    RoundedRectangle(cornerRadius: 8)
                        .stroke(
                            node == nil ? Color.blue.opacity(0.45) : Color.black.opacity(0.18),
                            style: StrokeStyle(lineWidth: 1, dash: node == nil ? [5, 4] : [])
                        )
                )
        )
    }
}

private struct CircuitReportTimelineView: View {
    let slotCount: Int
    let layout: CircuitReportLayout

    var body: some View {
        Canvas { context, _ in
            let safeSlotCount = max(slotCount, 1)
            let axisY = layout.canvasPadding + 18
            let firstX = layout.canvasPadding + layout.laneLabelWidth + layout.columnSpacing
            let stepX = layout.slotWidth + layout.columnSpacing
            let lastX = firstX
                + CGFloat(safeSlotCount) * layout.slotWidth
                + CGFloat(max(safeSlotCount - 1, 0)) * layout.columnSpacing

            var axisPath = Path()
            axisPath.move(to: CGPoint(x: firstX, y: axisY))
            axisPath.addLine(to: CGPoint(x: lastX, y: axisY))
            context.stroke(axisPath, with: .color(Color.secondary.opacity(0.72)), lineWidth: 1)

            for slot in 0..<safeSlotCount {
                let x = firstX + CGFloat(slot) * stepX
                var tick = Path()
                tick.move(to: CGPoint(x: x, y: axisY - 5))
                tick.addLine(to: CGPoint(x: x, y: axisY + 5))
                context.stroke(tick, with: .color(Color.secondary.opacity(0.72)), lineWidth: 1)
                context.draw(
                    Text("t\(slot)")
                        .font(.caption2.monospacedDigit())
                        .foregroundColor(.secondary),
                    at: CGPoint(x: x + 4, y: axisY - 12),
                    anchor: .leading
                )
            }
        }
    }
}

private struct CircuitReportConnectorOverlayView: View {
    let modeCount: Int
    let slotCount: Int
    let nodes: [CircuitNode]
    let layout: CircuitReportLayout

    var body: some View {
        Canvas { context, _ in
            guard modeCount > 0, slotCount > 0 else { return }
            let groupedBySlot = Dictionary(grouping: nodes) { $0.slot }
            let baseWidth: CGFloat = 1.4
            let laneColor = Color.black.opacity(0.50)
            let couplerColor = Color.black.opacity(0.65)

            for mode in 0..<modeCount {
                let y = laneCenterY(mode)
                var lanePath = Path()
                lanePath.move(to: CGPoint(x: leftLaneX, y: y))
                lanePath.addLine(to: CGPoint(x: rightLaneX, y: y))
                context.stroke(
                    lanePath,
                    with: .color(laneColor),
                    style: StrokeStyle(lineWidth: baseWidth, lineCap: .round)
                )
            }

            for slot in 0..<slotCount {
                guard let slotNodes = groupedBySlot[slot], slotNodes.count > 1 else { continue }
                let x = slotCenterX(slot)
                let sortedModes = slotNodes.map(\.mode).sorted()
                let y0 = laneCenterY(sortedModes.first ?? 0)
                let y1 = laneCenterY(sortedModes.last ?? 0)

                var couplerPath = Path()
                couplerPath.move(to: CGPoint(x: x, y: y0))
                couplerPath.addLine(to: CGPoint(x: x, y: y1))
                context.stroke(
                    couplerPath,
                    with: .color(couplerColor),
                    style: StrokeStyle(lineWidth: baseWidth, lineCap: .round)
                )

                for mode in Set(slotNodes.map(\.mode)) {
                    let y = laneCenterY(mode)
                    let rect = CGRect(x: x - 2.3, y: y - 2.3, width: 4.6, height: 4.6)
                    context.fill(Path(ellipseIn: rect), with: .color(Color.black.opacity(0.88)))
                }
            }
        }
    }

    private var leftLaneX: CGFloat {
        layout.canvasPadding + layout.laneLabelWidth + layout.columnSpacing + 6
    }

    private var rightLaneX: CGFloat {
        leftLaneX
            + CGFloat(slotCount) * layout.slotWidth
            + CGFloat(max(slotCount - 1, 0)) * layout.columnSpacing
            - 12
    }

    private func laneCenterY(_ mode: Int) -> CGFloat {
        layout.canvasPadding
            + layout.timelineHeaderHeight
            + CGFloat(mode) * (layout.slotHeight + layout.rowSpacing)
            + layout.slotHeight / 2
    }

    private func slotCenterX(_ slot: Int) -> CGFloat {
        leftLaneX + CGFloat(slot) * (layout.slotWidth + layout.columnSpacing) + layout.slotWidth / 2
    }
}
