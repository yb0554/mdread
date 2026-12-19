import Foundation
import QuickLookUI
import UniformTypeIdentifiers

@objc(MdreadQuickLookProvider)
final class MdreadQuickLookProvider: QLPreviewProvider, QLPreviewingController {
    func providePreview(for request: QLFilePreviewRequest) async throws -> QLPreviewReply {
        let fileURL = request.fileURL
        return QLPreviewReply(
            dataOfContentType: .html,
            contentSize: CGSize(width: 920, height: 720)
        ) { reply in
            reply.title = fileURL.lastPathComponent
            reply.stringEncoding = .utf8
            let accessed = fileURL.startAccessingSecurityScopedResource()
            defer {
                if accessed {
                    fileURL.stopAccessingSecurityScopedResource()
                }
            }
            guard let html = MDReadQuickLookBridge.renderFile(atPath: fileURL.path) else {
                let error = NSError(
                    domain: "com.mdread.reader.quicklook",
                    code: 1,
                    userInfo: [NSLocalizedDescriptionKey: "Unable to render Markdown"]
                )
                throw error
            }
            return html
        }
    }
}
