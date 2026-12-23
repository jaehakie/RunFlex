package app.runflex.calendarbridge;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;

public final class TimeBlocksTest {
    private static TimeBlocks.Block block(String from, String until, boolean allDay, boolean tentative) {
        return new TimeBlocks.Block(Instant.parse(from), Instant.parse(until), allDay, tentative);
    }

    private static void check(boolean passed, String message) {
        if (!passed) throw new AssertionError(message);
    }

    public static void main(String[] args) throws Exception {
        ZoneId sydney = ZoneId.of("Australia/Sydney");
        LocalDate target = LocalDate.of(2026, 10, 4);
        LocalDate tomorrow = target.plusDays(1);
        TimeBlocks.Block allDay = block("2026-10-04T00:00:00Z", "2026-10-05T00:00:00Z", true, false);
        check(allDay.overlaps(target, tomorrow, sydney), "All-day dates stay on the intended day after a DST change");
        check(!allDay.overlaps(tomorrow, tomorrow.plusDays(1), sydney), "The all-day end is exclusive");
        TimeBlocks.Block overnight = block("2026-10-03T13:30:00Z", "2026-10-03T14:30:00Z", false, false);
        check(overnight.overlaps(target, tomorrow, sydney), "An event beginning before local midnight can overlap the window");
        check(!block("2026-10-03T13:00:00Z", "2026-10-03T14:00:00Z", false, false)
            .overlaps(target, tomorrow, sydney), "An event ending exactly at the boundary stays outside");

        TimeBlocks blocks = new TimeBlocks();
        blocks.add(allDay);
        TimeBlocks.Block tentative = block("2026-10-04T01:00:00Z", "2026-10-04T01:15:00Z", false, true);
        blocks.add(tentative);
        blocks.add(tentative);
        TimeBlocks.Block firstOccurrence = block("2026-10-04T02:00:00Z", "2026-10-04T03:00:00Z", false, true);
        TimeBlocks.Block alsoBusy = block("2026-10-04T02:00:00Z", "2026-10-04T03:00:00Z", false, false);
        TimeBlocks.Block secondOccurrence = block("2026-10-11T02:00:00Z", "2026-10-11T03:00:00Z", false, true);
        blocks.add(alsoBusy);
        blocks.add(firstOccurrence);
        blocks.add(secondOccurrence);
        blocks.add(block("2026-10-04T02:30:00Z", "2026-10-04T04:00:00Z", false, true));
        check(blocks.size() == 5, "Duplicate times are collapsed; partial overlaps and separate occurrences survive");
        Instant stamp = Instant.parse("2026-10-03T00:00:00Z");
        String calendar = blocks.toCalendar(sydney, stamp);
        check(calendar.contains("X-WR-TIMEZONE:Australia/Sydney\r\n"), "Calendar declares the date zone");
        check(calendar.contains("DTSTART;VALUE=DATE:20261004\r\nDTEND;VALUE=DATE:20261005\r\n"), "All-day values keep exclusive dates");
        check(calendar.contains("DTSTART:20261004T020000Z\r\nDTEND:20261004T030000Z\r\nSTATUS:CONFIRMED\r\n"), "Confirmed copy wins");
        check(calendar.contains("DTSTART:20261011T020000Z\r\nDTEND:20261011T030000Z\r\nSTATUS:TENTATIVE\r\n"), "Separate occurrence stays tentative");
        check(calendar.equals(blocks.toCalendar(sydney, stamp)), "Export is deterministic for the same input");
        check(!calendar.contains("DESCRIPTION:") && !calendar.contains("ATTENDEE:"), "The file contains only time and availability data");
        if (args.length == 1) Files.write(Paths.get(args[0]), calendar.getBytes(StandardCharsets.UTF_8));
        System.out.println("Calendar bridge format, DST, overlap, deduplication and privacy tests passed");
    }
}
