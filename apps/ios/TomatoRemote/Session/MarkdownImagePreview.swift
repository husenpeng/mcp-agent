//
//  MarkdownImagePreview.swift
//  Tomato Remote
//
//  A design check for `![alt](url)` rendering, reachable only from a debug
//  launch argument: one answer whose picture must draw as a picture.
//

#if DEBUG
    import SwiftUI

    /// One markdown answer with a remote image, a captioned image and an
    /// unreadable Mac path, so a screenshot shows all three outcomes.
    struct MarkdownImagePreview: View {
        private static let answer = """
        这是一张手机端渲染的图片示例：

        ![Tomato 品牌图](https://www.python.org/static/img/python-logo.png)

        下面这张带标题，地址后面的引号不属于 URL：
        ![截图 "说明"](https://www.python.org/static/img/python-logo.png)

        这一张写在句子里：前文 ![小图](https://www.python.org/static/img/python-logo.png) 后文。

        这一张指向 Mac 本地文件，手机读不到：
        ![本地文件](/Users/underdog/Desktop/shot.png)
        """

        var body: some View {
            ScrollView {
                MarkdownView(text: Self.answer)
                    .padding(.horizontal, 18)
                    .padding(.vertical, 16)
            }
            .background(TomatoSurface.page)
        }
    }
#endif
