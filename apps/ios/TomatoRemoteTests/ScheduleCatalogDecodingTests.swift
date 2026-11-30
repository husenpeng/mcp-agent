//
//  ScheduleCatalogDecodingTests.swift
//  TomatoRemoteTests
//
//  The phone reads the Host's `schedule/catalog` entries. A task the Host filed
//  under no Session omits `sessionId`, and one bad entry used to fail the whole
//  array decode, leaving the schedule page with nothing to load.
//

@testable import TomatoRemote
import XCTest

final class ScheduleCatalogDecodingTests: XCTestCase {
    /// A catalog entry without `sessionId` still decodes, and the rest of the
    /// array survives with it.
    func testEntryWithoutFiledSessionDecodes() throws {
        let json = #"""
        [
          {"id":"s-1","kind":"daily","title":"每天检查发布","prompt":"检查发布状态",
           "scheduledAt":"2026-11-27T01:00:00.000Z","status":"active","time":"09:00","timeZone":"Asia/Shanghai",
           "target":{"kind":"new_once"}},
          {"id":"s-2","kind":"every","title":"每小时提醒","prompt":"喝水",
           "scheduledAt":"2026-11-27T02:00:00.000Z","status":"active","everySeconds":3600,"sessionId":"sess-9"}
        ]
        """#
        let entries = try JSONDecoder().decode([ScheduleEntry].self, from: Data(json.utf8))

        XCTAssertEqual(entries.count, 2)
        XCTAssertNil(entries[0].sessionId, "a task filed under no Session keeps an absent binding")
        XCTAssertEqual(entries[1].sessionId, "sess-9")
        XCTAssertEqual(entries[0].recurrence, "每天 09:00")
    }

    /// The Host's `rrule` kind is a recurrence, not the one-shot fallback.
    func testRRuleEntryReadsItsRule() throws {
        let json = #"""
        {"id":"s-3","kind":"rrule","title":"每周一三五","prompt":"整理周报",
         "scheduledAt":"2026-11-28T01:00:00.000Z","status":"active","sessionId":"sess-1",
         "rrule":"DTSTART:20261127T010000Z\nRRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR"}
        """#
        let entry = try JSONDecoder().decode(ScheduleEntry.self, from: Data(json.utf8))

        XCTAssertEqual(entry.recurrence, "重复 FREQ=WEEKLY;BYDAY=MO,WE,FR")
    }
}
