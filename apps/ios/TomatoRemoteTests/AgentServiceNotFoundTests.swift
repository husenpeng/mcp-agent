//
//  AgentServiceNotFoundTests.swift
//  TomatoRemoteTests
//
//  A 404 from the BFF means one of two things: the deployment does not mount
//  the agent-v2 routes (Next answers its HTML 404 page), or the session the
//  phone pinned is gone (the service answers code 40401). Neither is a parse
//  failure, and both must read as something the owner can act on.
//

@testable import TomatoRemote
import XCTest

final class AgentServiceNotFoundTests: XCTestCase {
    /// Client whose transport answers as told.
    private func client(status: Int, body: String, contentType: String = "application/json") throws -> AgentServiceClient {
        let base = try XCTUnwrap(URL(string: "https://service.example"))
        var client = AgentServiceClient(base: base, sessionId: "cookie-session")
        client.fetch = { request in
            let url = try XCTUnwrap(request.url)
            let response = try XCTUnwrap(HTTPURLResponse(
                url: url,
                statusCode: status,
                httpVersion: nil,
                headerFields: ["Content-Type": contentType]
            ))
            return (Data(body.utf8), response)
        }
        return client
    }

    /// The deployed BFF without the agent-v2 routes answers Next's HTML 404.
    /// That is a missing deployment, not an unreadable body.
    func testHtmlNotFoundReadsAsMissingDeployment() async throws {
        let client = try client(
            status: 404,
            body: "<!DOCTYPE html><html><body>404</body></html>",
            contentType: "text/html; charset=utf-8"
        )

        do {
            _ = try await client.listModels()
            XCTFail("an HTML 404 must not produce a model list")
        } catch let error as AgentServiceError {
            guard case let .notDeployed(detail) = error else {
                return XCTFail("expected .notDeployed, got \(error)")
            }
            XCTAssertTrue(detail.contains("404"), detail)
            let text = try XCTUnwrap(error.errorDescription)
            XCTAssertTrue(text.contains("尚未部署"), text)
            XCTAssertFalse(text.contains("无法解析"), text)
        }
    }

    /// A bare FastAPI 404 (`{"detail":"Not Found"}`) carries no envelope code;
    /// it still names the missing route, not "服务端返回 0".
    func testBareJsonNotFoundReadsAsMissingDeployment() async throws {
        let client = try client(status: 404, body: #"{"detail":"Not Found"}"#)

        do {
            _ = try await client.listModels()
            XCTFail("a bare 404 must not produce a model list")
        } catch let error as AgentServiceError {
            guard case .notDeployed = error else {
                return XCTFail("expected .notDeployed, got \(error)")
            }
        }
    }

    /// The service's SESSION_NOT_FOUND envelope keeps its own case so the
    /// caller can drop the pinned session and open a new one.
    func testSessionNotFoundKeepsItsCode() async throws {
        let client = try client(
            status: 404,
            body: #"{"code":40401,"message":"SESSION_NOT_FOUND","data":null}"#
        )

        do {
            _ = try await client.messages(sessionId: "gone")
            XCTFail("a gone session must not produce a history page")
        } catch let error as AgentServiceError {
            guard case let .rejected(code, _) = error else {
                return XCTFail("expected .rejected, got \(error)")
            }
            XCTAssertEqual(code, 40401)
        }
    }

    /// A 404 on a successful-looking envelope is still a refusal, never a
    /// decode success with missing data.
    func testNotFoundNeverDecodesAsSuccess() async throws {
        let client = try client(status: 404, body: #"{"code":0,"message":"ok","data":null}"#)

        do {
            _ = try await client.sessions()
            XCTFail("a 404 must not decode as a session list")
        } catch is AgentServiceError {
            // Any typed service failure is fine; a DecodingError is not.
        }
    }
}