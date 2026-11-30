//
//  RobotRoomWireTests.swift
//  TomatoRemoteTests
//
//  The current Robot and WorkTeam wire contracts: installation, standard
//  conversations, Tickets, member Session references, and complete Room specs.
//

@testable import TomatoRemote
import XCTest

final class RobotRoomWireTests: XCTestCase {
    /// Installation belongs to an exact revision, not to the robot as a whole.
    func testInstallationMatchesBoundRevisionAndDependencies() throws {
        let robot = try JSONDecoder().decode(Robot.self, from: Data(#"""
        {"id":"robot-1","name":"研究员","spec":{"spec":"spec-1","revision":3},"state":"idle","createdAt":1,
         "installation":{"ref":{"spec":"spec-1","revision":3},"installedAt":2}}
        """#.utf8))
        XCTAssertTrue(robot.isBoundRevisionInstalled)

        let capability = try JSONDecoder().decode(RobotCapability.self, from: Data(#"""
        {"workspaceRoots":["/tmp/work"],"skills":["research"],"plugins":[],"mcpServers":[]}
        """#.utf8))
        XCTAssertTrue(capability.requiresInstallation)
    }

    /// Standard conversations and automated runs project to different owners.
    func testSessionProjectionsDistinguishConversationAndRun() throws {
        let conversation = try JSONDecoder().decode(SessionSummary.self, from: Data(#"""
        {"sessionId":"s1","updatedAt":1,"running":false,"blank":true,"agentAvailable":false,
         "projections":{"values":{"robotConversation":{"robotId":"robot-1"},"agentPreset":"robot:robot-1"}}}
        """#.utf8))
        XCTAssertEqual(conversation.robotConversationId, "robot-1")
        XCTAssertNil(conversation.robotRunId)
        XCTAssertTrue(conversation.isRobotRun)

        let run = try JSONDecoder().decode(SessionSummary.self, from: Data(#"""
        {"sessionId":"s2","updatedAt":2,"running":false,"blank":false,"agentAvailable":false,
         "projections":{"values":{"robotRun":{"robotId":"robot-1","runId":"run-1"}}}}
        """#.utf8))
        XCTAssertNil(run.robotConversationId)
        XCTAssertEqual(run.robotRunId, "robot-1")
    }

    /// Tickets and member messages expose the persistent execution Session.
    func testWorkAndMemberSessionReferenceDecode() throws {
        let work = try JSONDecoder().decode(RoomWorkRecord.self, from: Data(#"""
        {"ticket":"ticket-1","room":"room-1","thread":"room-1#4","member":"writer","subject":"写摘要",
         "sender":"human:operator","strength":"explicit","state":"ready","rounds":2,
         "review":{"rounds":1,"findings":[]},"at":3}
        """#.utf8))
        XCTAssertEqual(work.id, "ticket-1")
        XCTAssertEqual(work.state, "ready")
        XCTAssertEqual(work.review?.rounds, 1)

        let message = try JSONDecoder().decode(RoomMessage.self, from: Data(#"""
        {"id":"m1","room":"room-1","seq":4,"episode":"episode-1","kind":"activity","text":"完成摘要",
         "author":{"kind":"member","id":"writer"},"sessionRef":{"sessionId":"room-room-1-writer","turn":2},
         "activity":{"label":"摘要","tools":["write"],"done":true},"at":4,"depth":1}
        """#.utf8))
        XCTAssertEqual(message.sessionRef?.sessionId, "room-room-1-writer")
        XCTAssertEqual(message.sessionRef?.turn, 2)
        XCTAssertEqual(message.activity?.tools, ["write"])
    }

    /// Settings retain the complete spec and the explicit supervisor.
    func testRoomKeepsRawSpecForRevisionEditing() throws {
        let room = try JSONDecoder().decode(Room.self, from: Data(#"""
        {"id":"room-1","revision":4,"state":"active","createdAt":1,"updatedAt":2,
         "spec":{"name":"产品团队","charter":"交付研究","members":[],
                "routing":{"humanDefault":"coordinator","coordinator":"supervisor","maxFanout":3,"floor":1},
                "guard":{"maxDepth":7},"review":{"selfReview":true,"acceptance":true,"maxRounds":3}}}
        """#.utf8))
        XCTAssertEqual(room.rawSpec["routing"]?["coordinator"]?.stringValue, "supervisor")
        XCTAssertEqual(room.rawSpec["guard"]?["maxDepth"]?.doubleValue, 7)
        XCTAssertEqual(room.rawSpec["review"]?["maxRounds"]?.doubleValue, 3)
    }
}
