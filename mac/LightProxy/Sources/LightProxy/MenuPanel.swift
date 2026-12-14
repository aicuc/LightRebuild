import SwiftUI
import Combine

/// The UI only displays this snapshot; owning, observing and changing the proxy
/// belong to the application controller, not the view.
struct MenuState: Equatable {
    enum Status: Equatable {
        case stopped, starting, running, error
    }

    struct Node: Equatable, Identifiable {
        var name: String
        var type: String? = nil
        var delayMs: Int? = nil
        var id: String { name }
    }

    struct Group: Equatable, Identifiable {
        var name: String
        var selected: String?
        var nodes: [Node]
        var type: String = "Selector"
        var requested: String? = nil
        var id: String { name }
    }

    var mode = "rule"
    var status: Status = .stopped
    var uploadBytesPerSecond: Int64 = 0
    var downloadBytesPerSecond: Int64 = 0
    var totalUploadBytes: Int64 = 0
    var totalDownloadBytes: Int64 = 0
    var subscriptionName: String? = nil
    var groups: [Group] = []
    var errorMessage: String? = nil
    var systemProxyActive = false
    var pendingRecovery = false
    var proxyPort: UInt16? = nil
    var tunActive = false
    var tunBusy = false
}

struct MenuPanel: View {
    var state: MenuState
    var onSubscription: () -> Void
    var onRefresh: () -> Void
    var onSystemProxy: () -> Void
    var onToggleTun: () -> Void
    var onSelect: (String, String) -> Void
    var onQuit: () -> Void

    @StateObject private var routeSelection = RouteSelection()

    private let ink = Color.primary
    private let muted = Color.secondary
    private let accent = Color(red: 0.12, green: 0.51, blue: 0.48)

    private var statusText: String {
        switch state.status {
        case .stopped: return "未连接"
        case .starting: return "正在启动"
        case .running: return "核心运行中"
        case .error: return "需要关注"
        }
    }

    private var statusColor: Color {
        switch state.status {
        case .stopped: return .secondary
        case .starting: return .orange
        case .running: return accent
        case .error: return .red
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            header
            Divider().padding(.horizontal, 18)

            VStack(alignment: .leading, spacing: 16) {
                trafficCard
                subscriptionSection
                systemProxySection
                tunSection
                if let message = state.errorMessage, !message.isEmpty {
                    HStack(alignment: .top, spacing: 7) {
                        Image(systemName: "exclamationmark.circle.fill")
                        Text(message).fixedSize(horizontal: false, vertical: true)
                    }
                    .font(.system(size: 11))
                    .foregroundStyle(.red)
                    .accessibilityLabel("错误：\(message)")
                }
                groupsSection
            }
            .padding(18)

            Divider().padding(.horizontal, 18)
            HStack {
                Text("本机代理")
                    .font(.system(size: 11))
                    .foregroundStyle(muted)
                Spacer()
                Button("退出", action: onQuit)
                    .buttonStyle(.plain)
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(muted)
            }
            .padding(.horizontal, 18)
            .padding(.vertical, 12)
        }
        .frame(width: 360)
        .background(Color(nsColor: .windowBackgroundColor))
    }

    private var header: some View {
        HStack(spacing: 11) {
            ZStack {
                RoundedRectangle(cornerRadius: 10)
                    .fill(accent.opacity(0.12))
                    .frame(width: 36, height: 36)
                Image(systemName: "network")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(accent)
            }
            VStack(alignment: .leading, spacing: 3) {
                Text("轻盈代理")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(ink)
                HStack(spacing: 5) {
                    Circle().fill(statusColor).frame(width: 6, height: 6)
                    Text(statusText)
                        .font(.system(size: 11))
                        .foregroundStyle(muted)
                }
            }
            Spacer(minLength: 0)
            if state.status == .starting { ProgressView().controlSize(.small) }
        }
        .padding(.horizontal, 18)
        .padding(.vertical, 16)
    }

    private var trafficCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("实时流量")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(muted)
                Spacer()
                Text(state.status == .running ? "LIVE" : "—")
                    .font(.system(size: 9, weight: .bold, design: .rounded))
                    .tracking(0.8)
                    .foregroundStyle(state.status == .running ? accent : muted)
            }
            HStack(spacing: 0) {
                metric(title: "下载", symbol: "arrow.down", value: state.downloadBytesPerSecond)
                Rectangle().fill(Color.primary.opacity(0.08)).frame(width: 1, height: 32)
                    .padding(.horizontal, 15)
                metric(title: "上传", symbol: "arrow.up", value: state.uploadBytesPerSecond)
            }
            HStack(spacing: 4) {
                Text("核心累计")
                Text("↓ \(Self.bytes(state.totalDownloadBytes))")
                Text("·")
                Text("↑ \(Self.bytes(state.totalUploadBytes))")
            }
            .font(.system(size: 10))
            .foregroundStyle(muted)
        }
        .padding(14)
        .background(accent.opacity(0.07), in: RoundedRectangle(cornerRadius: 12))
    }

    private func metric(title: String, symbol: String, value: Int64) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 4) {
                Image(systemName: symbol).font(.system(size: 9, weight: .bold))
                Text(title).font(.system(size: 10))
            }
            .foregroundStyle(muted)
            Text(Self.bytes(value) + "/s")
                .font(.system(size: 17, weight: .semibold, design: .rounded))
                .monospacedDigit()
                .lineLimit(1)
                .minimumScaleFactor(0.75)
                .foregroundStyle(ink)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }

    private var subscriptionSection: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("订阅")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(muted)
                Spacer()
                Button(action: onRefresh) {
                    Image(systemName: "arrow.clockwise")
                }
                .buttonStyle(.plain)
                .disabled(state.subscriptionName == nil)
                .help("刷新订阅")
                .accessibilityLabel("刷新订阅")
                Button("订阅地址…", action: onSubscription)
                    .buttonStyle(.plain)
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(accent)
            }
            HStack(spacing: 8) {
                Image(systemName: "link")
                    .font(.system(size: 11))
                    .foregroundStyle(accent)
                Text(state.subscriptionName ?? "请填写订阅地址")
                    .font(.system(size: 12, weight: .medium))
                    .lineLimit(1)
                Spacer(minLength: 0)
            }
            .padding(.vertical, 10)
            .padding(.horizontal, 11)
            .background(Color.primary.opacity(0.035), in: RoundedRectangle(cornerRadius: 9))
        }
    }

    private var systemProxySection: some View {
        HStack(spacing: 8) {
            VStack(alignment: .leading, spacing: 3) {
                Text("系统代理").font(.system(size: 11, weight: .semibold))
                Text(state.systemProxyActive ? "已启用，退出时恢复原设置" : (state.pendingRecovery ? "需要恢复之前的网络设置" : "未启用"))
                    .font(.system(size: 10)).foregroundStyle(.secondary)
            }
            Spacer()
            Group {
                Button(state.systemProxyActive || state.pendingRecovery ? "恢复原设置" : "启用") { onSystemProxy() }
                    .buttonStyle(.plain)
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(accent)
                    .disabled(!state.pendingRecovery && !state.systemProxyActive && state.status != .running)
            }
        }
        .padding(.vertical, 8)
    }

    private var tunSection: some View {
        HStack {
            Text("独立 TUN 虚拟网卡").font(.system(size: 11, weight: .semibold))
            Spacer()
            Button(state.tunActive ? "关闭" : "开启", action: onToggleTun)
                .disabled(state.tunBusy)
        }
    }

    private var selectedGroup: MenuState.Group? {
        state.groups.first { $0.id == routeSelection.selectedGroupID }
            ?? state.groups.first { $0.type == "Selector" && $0.name.uppercased() != "GLOBAL" }
            ?? state.groups.first { $0.name.uppercased() != "GLOBAL" }
            ?? state.groups.first
    }

    private var groupsSection: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("快速切换路线")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(muted)
                Spacer()
                if let selected = selectedGroup?.selected {
                    Text("当前：\(selected)")
                        .font(.system(size: 10))
                        .foregroundStyle(muted)
                        .lineLimit(1)
                        .truncationMode(.middle)
                }
            }
            if state.groups.isEmpty {
                Text(state.status == .running ? "当前没有可切换的节点分组" : "连接后显示可切换的路线")
                    .font(.system(size: 11))
                    .foregroundStyle(muted)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.vertical, 8)
            } else {
                if state.groups.count > 1 {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 5) {
                            ForEach(state.groups) { group in
                                Button {
                                    routeSelection.selectedGroupID = group.id
                                } label: {
                                    Text(group.name)
                                        .font(.system(size: 10, weight: .medium))
                                        .lineLimit(1)
                                        .padding(.horizontal, 9)
                                        .padding(.vertical, 5)
                                        .foregroundStyle(selectedGroup?.id == group.id ? accent : muted)
                                        .background(selectedGroup?.id == group.id ? accent.opacity(0.12) : Color.primary.opacity(0.035), in: Capsule())
                                }
                                .buttonStyle(.plain)
                                .accessibilityLabel("路线分组，\(group.name)")
                                .accessibilityAddTraits(selectedGroup?.id == group.id ? .isSelected : [])
                            }
                        }
                    }
                }
                if let group = selectedGroup {
                    ScrollView {
                        LazyVStack(spacing: 3) {
                            ForEach(group.nodes) { node in
                                Button {
                                    onSelect(group.name, node.name)
                                } label: {
                                    HStack(spacing: 8) {
                                        Image(systemName: node.name == group.selected ? "checkmark.circle.fill" : "circle")
                                            .font(.system(size: 13))
                                            .foregroundStyle(node.name == group.selected ? accent : muted.opacity(0.5))
                                        Text(node.name)
                                            .font(.system(size: 11, weight: node.name == group.selected ? .semibold : .regular))
                                            .foregroundStyle(ink)
                                            .lineLimit(1)
                                            .truncationMode(.middle)
                                        Spacer(minLength: 0)
                                        if let delay = node.delayMs {
                                            Text("\(delay) ms")
                                                .font(.system(size: 10, design: .rounded))
                                                .foregroundStyle(muted)
                                        }
                                    }
                                    .padding(.horizontal, 10)
                                    .padding(.vertical, 7)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .background(node.name == group.selected ? accent.opacity(0.08) : Color.primary.opacity(0.025), in: RoundedRectangle(cornerRadius: 8))
                                    .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                                .disabled(state.status != .running)
                                .accessibilityLabel("\(node.name)\(node.name == group.selected ? "，当前路线" : "")")
                            }
                        }
                    }
                    .frame(height: 180)
                }
            }
        }
    }

    private static func bytes(_ value: Int64) -> String {
        let bytes = max(0, Double(value))
        let units = ["B", "KB", "MB", "GB", "TB"]
        var amount = bytes
        var index = 0
        while amount >= 1024 && index < units.count - 1 {
            amount /= 1024
            index += 1
        }
        return String(format: index == 0 ? "%.0f %@" : "%.1f %@", amount, units[index])
    }
}

private struct HeaderButtonStyle: ButtonStyle {
    var tint: Color
    var filled: Bool

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 11, weight: .semibold))
            .foregroundStyle(filled ? Color.white : Color.primary)
            .padding(.horizontal, 13)
            .padding(.vertical, 7)
            .background(filled ? tint : Color.primary.opacity(0.07), in: Capsule())
            .opacity(configuration.isPressed ? 0.7 : 1)
    }
}

private final class RouteSelection: ObservableObject {
    @Published var selectedGroupID: String?
}
