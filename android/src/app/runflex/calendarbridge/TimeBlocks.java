package app.runflex.calendarbridge;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.nio.charset.StandardCharsets;

final class TimeBlocks {
    static final int LIMIT = 1_000;
    private static final DateTimeFormatter DATE = DateTimeFormatter.ofPattern("uuuuMMdd", Locale.ROOT);
    private static final DateTimeFormatter UTC = DateTimeFormatter.ofPattern("uuuuMMdd'T'HHmmss'Z'", Locale.ROOT)
        .withZone(ZoneOffset.UTC);

    static final class Block {
        final Instant start;
        final Instant end;
        final boolean allDay;
        final boolean tentative;

        Block(Instant start, Instant end, boolean allDay, boolean tentative) {
            this.start = start;
            this.end = end;
            this.allDay = allDay;
            this.tentative = tentative;
        }

        private LocalDate onDate(Instant value) {
            return value.atOffset(ZoneOffset.UTC).toLocalDate();
        }

        boolean overlaps(LocalDate from, LocalDate until, ZoneId zone) {
            if (!start.isBefore(end)) return false;
            if (allDay) {
                final LocalDate first = onDate(start);
                final LocalDate last = onDate(end);
                return first.isBefore(last) && first.isBefore(until) && last.isAfter(from);
            }
            return start.isBefore(until.atStartOfDay(zone).toInstant()) &&
                end.isAfter(from.atStartOfDay(zone).toInstant());
        }

        private String formattedStart() {
            return allDay ? DATE.format(onDate(start)) : UTC.format(start);
        }

        private String formattedEnd() {
            if (allDay) return DATE.format(onDate(end));
            Instant wholeSecond = end.truncatedTo(ChronoUnit.SECONDS);
            return UTC.format(wholeSecond.equals(end) ? wholeSecond : wholeSecond.plusSeconds(1));
        }

        private String identity() {
            return (allDay ? "date|" : "utc|") + formattedStart() + "|" + formattedEnd();
        }
    }

    private final Map<String, Block> distinct = new HashMap<>();

    void add(Block block) {
        String key = block.identity();
        Block existing = distinct.get(key);
        // A confirmed copy makes the same interval busy. Keep partial overlaps as separate blocks.
        if (existing == null || (existing.tentative && !block.tentative)) distinct.put(key, block);
    }

    int size() { return distinct.size(); }

    String toCalendar(ZoneId zone, Instant exportedAt) {
        List<Block> sorted = new ArrayList<>(distinct.values());
        sorted.sort(Comparator.comparing((Block block) -> block.start)
            .thenComparing(block -> block.end).thenComparing(block -> block.allDay));
        StringBuilder result = new StringBuilder("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n");
        line(result, "PRODID:-//RunFlex//Calendar Bridge//EN");
        line(result, "CALSCALE:GREGORIAN");
        line(result, "X-WR-TIMEZONE:" + zone.getId());
        String stamp = UTC.format(exportedAt);
        for (Block block : sorted) {
            line(result, "BEGIN:VEVENT");
            String uid = UUID.nameUUIDFromBytes(block.identity().getBytes(StandardCharsets.UTF_8)).toString();
            line(result, "UID:" + uid + "@runflex");
            line(result, "DTSTAMP:" + stamp);
            String parameter = block.allDay ? ";VALUE=DATE:" : ":";
            line(result, "DTSTART" + parameter + block.formattedStart());
            line(result, "DTEND" + parameter + block.formattedEnd());
            line(result, "STATUS:" + (block.tentative ? "TENTATIVE" : "CONFIRMED"));
            line(result, "TRANSP:OPAQUE");
            line(result, "SUMMARY:" + (block.tentative ? "Tentative time block" : "Busy time block"));
            line(result, "END:VEVENT");
        }
        line(result, "END:VCALENDAR");
        return result.toString();
    }

    private static void line(StringBuilder output, String ascii) {
        // These fields are ASCII. Fold long IANA zone names to the iCalendar line width.
        int offset = Math.min(75, ascii.length());
        output.append(ascii, 0, offset).append("\r\n");
        while (offset < ascii.length()) {
            int next = Math.min(offset + 74, ascii.length());
            output.append(' ').append(ascii, offset, next).append("\r\n");
            offset = next;
        }
    }
}
