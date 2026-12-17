//
//  MarkdownImageTests.swift
//  TomatoRemoteTests
//
//  A markdown answer links pictures with `![alt](url)`. The parser used to keep
//  that token inside a paragraph, so the row drew the literal text instead of
//  the picture; these cover the block split and the address classification.
//

@testable import TomatoRemote
import XCTest

final class MarkdownImageTests: XCTestCase {
    /// A paragraph that holds nothing but an image becomes one image block.
    func testStandaloneImageBecomesItsOwnBlock() {
        let blocks = MarkdownParser.blocks(of: "![截图](https://example.com/a.png)")
        XCTAssertEqual(blocks, [.image(alt: "截图", url: "https://example.com/a.png")])
    }

    /// Text around an image keeps its own paragraph, in document order.
    func testTextAroundAnImageSplitsIntoRuns() {
        let blocks = MarkdownParser.blocks(of: "看这张图：\n![结果](https://example.com/b.jpg)\n它说明了原因。")
        XCTAssertEqual(blocks, [
            .paragraph("看这张图："),
            .image(alt: "结果", url: "https://example.com/b.jpg"),
            .paragraph("它说明了原因。"),
        ])
    }

    /// An image inside a sentence is drawn on its own row between the words.
    func testInlineImageSplitsTheSentence() {
        let parts = MarkdownParser.splitImages("前文 ![图](https://x/y.png) 后文")
        XCTAssertEqual(parts, [
            .text("前文"),
            .image(alt: "图", url: "https://x/y.png"),
            .text("后文"),
        ])
    }

    /// A link (`[文字](url)`) is not an image and stays text.
    func testPlainLinkStaysText() {
        let blocks = MarkdownParser.blocks(of: "[文档](https://example.com/doc)")
        XCTAssertEqual(blocks, [.paragraph("[文档](https://example.com/doc)")])
    }

    /// A title after the address is allowed and is not part of the URL.
    func testImageWithTitleKeepsTheAddress() {
        let parts = MarkdownParser.splitImages("![a](https://x/y.png \"标题\")")
        XCTAssertEqual(parts, [.image(alt: "a", url: "https://x/y.png")])
    }

    /// An image needs the full width, like a code block or a table.
    func testImageClaimsFullWidth() {
        XCTAssertTrue(MarkdownParser.needsFullWidth("![a](https://x/y.png)"))
        XCTAssertFalse(MarkdownParser.needsFullWidth("只是一段文字"))
    }

    /// Addresses a phone can draw are classified; a Mac path cannot be.
    func testImageSourceClassification() throws {
        XCTAssertEqual(
            MarkdownImageSource("https://example.com/a.png"),
            try .remote(XCTUnwrap(URL(string: "https://example.com/a.png")))
        )
        XCTAssertNotNil(MarkdownImageSource("data:image/png;base64,iVBORw0KGgo="))
        XCTAssertEqual(
            MarkdownImageSource("/Users/me/Desktop/a.png"),
            .host("/Users/me/Desktop/a.png"),
            "a Mac path is read through the paired Host"
        )
        XCTAssertNil(MarkdownImageSource(""))
    }
}
