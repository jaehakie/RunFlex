package app.runflex.calendarbridge;

import android.Manifest;
import android.app.Activity;
import android.content.ContentUris;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.provider.CalendarContract.Attendees;
import android.provider.CalendarContract.Calendars;
import android.provider.CalendarContract.Events;
import android.provider.CalendarContract.Instances;
import android.view.View;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Spinner;
import android.widget.TextView;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class CalendarBridgeActivity extends Activity {
    private static final int READ_REQUEST = 1;
    private static final int WRITE_FILE_REQUEST = 2;
    private static final int[] PERIODS = {14, 30, 90};
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Set<Long> selected = new LinkedHashSet<>();
    private Button loadButton;
    private Button exportButton;
    private LinearLayout list;
    private TextView status;
    private Spinner period;
    private boolean busy;
    private byte[] prepared;
    private Export pendingExport;

    private static final class CalendarRow {
        final long id;
        final String name;
        final String accountType;

        CalendarRow(long id, String name, String accountType) {
            this.id = id;
            this.name = name;
            this.accountType = accountType;
        }
    }

    private static final class Export {
        final long[] calendars;
        final LocalDate from;
        final LocalDate until;
        final ZoneId zone;

        Export(long[] calendars, LocalDate from, LocalDate until, ZoneId zone) {
            this.calendars = calendars;
            this.from = from;
            this.until = until;
            this.zone = zone;
        }
    }

    private String say(String ko, String en) {
        return Locale.KOREAN.getLanguage().equals(Locale.getDefault().getLanguage()) ? ko : en;
    }

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        ScrollView scroll = new ScrollView(this);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        int inset = Math.round(22 * getResources().getDisplayMetrics().density);
        root.setPadding(inset, inset, inset, inset);
        scroll.addView(root);
        setContentView(scroll);

        TextView heading = new TextView(this);
        heading.setText("RunFlex Calendar Bridge");
        heading.setTextSize(24);
        if (android.os.Build.VERSION.SDK_INT >= 28) heading.setAccessibilityHeading(true);
        root.addView(heading);
        TextView intro = new TextView(this);
        intro.setText(say("선택한 캘린더의 바쁨·미정 시간만 .ics 파일에 저장해요. 일정 제목과 메모는 포함하지 않아요.",
            "Save busy and tentative times from the calendars you select. The .ics file contains no titles or notes."));
        root.addView(intro);

        loadButton = new Button(this);
        loadButton.setText(say("캘린더 목록 불러오기", "Load calendars"));
        loadButton.setOnClickListener(view -> {
            if (checkSelfPermission(Manifest.permission.READ_CALENDAR) == PackageManager.PERMISSION_GRANTED) loadCalendars();
            else requestPermissions(new String[] {Manifest.permission.READ_CALENDAR}, READ_REQUEST);
        });
        root.addView(loadButton);
        list = new LinearLayout(this);
        list.setOrientation(LinearLayout.VERTICAL);
        root.addView(list);

        TextView label = new TextView(this);
        label.setText(say("가져올 기간", "Export period"));
        period = new Spinner(this);
        period.setId(View.generateViewId());
        label.setLabelFor(period.getId());
        root.addView(label);
        String[] periodLabels = {say("앞으로 14일", "Next 14 days"), say("앞으로 30일", "Next 30 days"), say("앞으로 90일", "Next 90 days")};
        ArrayAdapter<String> adapter = new ArrayAdapter<>(this, android.R.layout.simple_spinner_item, periodLabels);
        adapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        period.setAdapter(adapter);
        period.setSelection(saved == null ? 2 : saved.getInt("period", 2));
        root.addView(period);
        exportButton = new Button(this);
        exportButton.setText(say("시간 블록을 파일로 저장", "Save time blocks to file"));
        exportButton.setOnClickListener(view -> prepare());
        root.addView(exportButton);
        status = new TextView(this);
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        status.setText(say("캘린더 목록을 불러온 뒤 사용할 캘린더를 선택하세요.", "Load the calendar list and choose the calendars to use."));
        root.addView(status);

        if (saved != null) {
            long[] selectedIds = saved.getLongArray("selected");
            if (selectedIds != null) for (long id : selectedIds) selected.add(id);
            long[] exportIds = saved.getLongArray("export");
            if (exportIds != null) pendingExport = new Export(exportIds, LocalDate.parse(saved.getString("from")),
                LocalDate.parse(saved.getString("until")), ZoneId.of(saved.getString("zone")));
            if (saved.getBoolean("loaded") && pendingExport == null &&
                checkSelfPermission(Manifest.permission.READ_CALENDAR) == PackageManager.PERMISSION_GRANTED) loadCalendars();
        }
        updateButtons();
    }

    @Override
    protected void onSaveInstanceState(Bundle saved) {
        super.onSaveInstanceState(saved);
        saved.putInt("period", period.getSelectedItemPosition());
        saved.putLongArray("selected", selected.stream().mapToLong(Long::longValue).toArray());
        saved.putBoolean("loaded", list.getChildCount() > 0);
        if (pendingExport != null) {
            saved.putLongArray("export", pendingExport.calendars);
            saved.putString("from", pendingExport.from.toString());
            saved.putString("until", pendingExport.until.toString());
            saved.putString("zone", pendingExport.zone.getId());
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(requestCode, permissions, results);
        if (requestCode != READ_REQUEST) return;
        if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) loadCalendars();
        else finishTask(say("캘린더 읽기 권한이 필요해요. 기기 설정에서 권한을 허용할 수 있어요.",
            "Calendar read permission is needed. You can allow it in your device settings."));
    }

    private void loadCalendars() {
        beginTask(say("기기에 표시되는 캘린더를 확인하고 있어요.", "Checking calendars visible on this device…"));
        worker.submit(() -> {
            String[] projection = {Calendars._ID, Calendars.CALENDAR_DISPLAY_NAME, Calendars.ACCOUNT_TYPE};
            List<CalendarRow> calendars = new ArrayList<>();
            try (Cursor cursor = getContentResolver().query(Calendars.CONTENT_URI, projection, Calendars.VISIBLE + " = ?",
                    new String[] {"1"}, Calendars.CALENDAR_DISPLAY_NAME + " COLLATE NOCASE")) {
                if (cursor == null) throw new IOException("Calendar provider unavailable");
                while (cursor.moveToNext()) calendars.add(new CalendarRow(cursor.getLong(0), cursor.getString(1), cursor.getString(2)));
                runIfOpen(() -> showCalendars(calendars));
            } catch (IOException | RuntimeException error) {
                runIfOpen(() -> finishTask(say("캘린더를 읽지 못했어요. 권한과 기기 캘린더 설정을 확인하세요.",
                    "Could not read calendars. Check permissions and your device calendar settings.")));
            }
        });
    }

    private void showCalendars(List<CalendarRow> calendars) {
        Set<Long> valid = new LinkedHashSet<>();
        for (CalendarRow row : calendars) valid.add(row.id);
        selected.retainAll(valid);
        list.removeAllViews();
        for (CalendarRow row : calendars) {
            CheckBox choice = new CheckBox(this);
            String name = row.name == null || row.name.trim().isEmpty() ? say("이름 없는 캘린더", "Unnamed calendar") : row.name;
            choice.setText(name + " · " + providerName(row.accountType));
            choice.setChecked(selected.contains(row.id));
            choice.setOnCheckedChangeListener((view, checked) -> {
                if (checked) selected.add(row.id);
                else selected.remove(row.id);
                updateButtons();
            });
            list.addView(choice);
        }
        finishTask(calendars.isEmpty()
            ? say("읽을 수 있는 캘린더가 없어요. 기기에서 표시와 동기화 설정을 확인하세요.",
                "No visible calendars found. Check calendar visibility and sync settings on this device.")
            : say("파일에 포함할 캘린더를 선택하세요.", "Choose the calendars to include."));
    }

    private String providerName(String accountType) {
        String type = accountType == null ? "" : accountType.toLowerCase(Locale.ROOT);
        if (type.contains("samsung")) return "Samsung";
        if (type.equals("com.google")) return "Google";
        if (type.equals("local")) return say("기기 저장", "On device");
        return say("기기 캘린더", "Device calendar");
    }

    private void prepare() {
        ZoneId zone = ZoneId.systemDefault();
        LocalDate today = LocalDate.now(zone);
        Export export = new Export(selected.stream().mapToLong(Long::longValue).toArray(), today,
            today.plusDays(PERIODS[period.getSelectedItemPosition()]), zone);
        beginTask(say("선택한 시간 블록을 읽고 있어요.", "Reading selected time blocks…"));
        worker.submit(() -> {
            try {
                TimeBlocks blocks = readBlocks(export);
                runIfOpen(() -> {
                    if (blocks.size() == 0) {
                        finishTask(say("선택한 기간에 저장할 바쁨·미정 시간이 없어요.", "No busy or tentative times in this period."));
                    } else if (blocks.size() > TimeBlocks.LIMIT) {
                        finishTask(say("시간 블록이 1,000개를 넘어요. 기간을 줄이거나 캘린더를 적게 선택하세요.",
                            "More than 1,000 blocks. Choose a shorter period or fewer calendars."));
                    } else {
                        pendingExport = export;
                        prepared = blocks.toCalendar(export.zone, Instant.now()).getBytes(StandardCharsets.UTF_8);
                        finishTask(say("파일을 저장할 위치를 선택하세요.", "Choose where to save the file."));
                        Intent save = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                        save.addCategory(Intent.CATEGORY_OPENABLE);
                        save.setType("text/calendar");
                        save.putExtra(Intent.EXTRA_TITLE, "runflex-time-blocks-" + export.from + ".ics");
                        try { startActivityForResult(save, WRITE_FILE_REQUEST); }
                        catch (RuntimeException error) { resetExport(); showSaveError(); }
                    }
                });
            } catch (IOException | RuntimeException error) {
                runIfOpen(() -> finishTask(say("시간 블록을 읽지 못했어요. 캘린더 읽기 권한을 확인하세요.",
                    "Could not read time blocks. Check your calendar read permission.")));
            }
        });
    }

    private TimeBlocks readBlocks(Export export) throws IOException {
        // All-day occurrences are stored on UTC date boundaries. Include those bounds before checking local overlap.
        long from = Math.min(export.from.atStartOfDay(export.zone).toInstant().toEpochMilli(),
            export.from.atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli());
        long until = Math.max(export.until.atStartOfDay(export.zone).toInstant().toEpochMilli(),
            export.until.atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli());
        Uri.Builder uri = Instances.CONTENT_URI.buildUpon();
        ContentUris.appendId(uri, from);
        ContentUris.appendId(uri, until);
        Uri query = uri.build();
        String[] projection = {Instances.BEGIN, Instances.END, Events.ALL_DAY, Events.STATUS,
            Events.AVAILABILITY, Events.SELF_ATTENDEE_STATUS};
        TimeBlocks result = new TimeBlocks();
        for (int offset = 0; offset < export.calendars.length; offset += 100) {
            String[] ids = new String[Math.min(100, export.calendars.length - offset)];
            for (int i = 0; i < ids.length; i++) ids[i] = Long.toString(export.calendars[offset + i]);
            String filter = Events.CALENDAR_ID + " IN (" + String.join(",", Collections.nCopies(ids.length, "?")) + ")";
            try (Cursor cursor = getContentResolver().query(query, projection, filter, ids, Instances.BEGIN)) {
                if (cursor == null) throw new IOException("Instance query failed");
                while (cursor.moveToNext()) {
                    if (cursor.isNull(0) || cursor.isNull(1)) continue;
                    boolean free = cursor.getInt(4) == Events.AVAILABILITY_FREE;
                    boolean canceled = !cursor.isNull(3) && cursor.getInt(3) == Events.STATUS_CANCELED;
                    boolean declined = cursor.getInt(5) == Attendees.ATTENDEE_STATUS_DECLINED;
                    if (free || canceled || declined) continue;
                    boolean tentative = (!cursor.isNull(3) && cursor.getInt(3) == Events.STATUS_TENTATIVE) ||
                        cursor.getInt(4) == Events.AVAILABILITY_TENTATIVE || cursor.getInt(5) == Attendees.ATTENDEE_STATUS_TENTATIVE;
                    TimeBlocks.Block block = new TimeBlocks.Block(Instant.ofEpochMilli(cursor.getLong(0)),
                        Instant.ofEpochMilli(cursor.getLong(1)), cursor.getInt(2) != 0, tentative);
                    if (block.overlaps(export.from, export.until, export.zone)) result.add(block);
                    if (result.size() > TimeBlocks.LIMIT) return result;
                }
            }
        }
        return result;
    }

    @Override
    protected void onActivityResult(int requestCode, int result, Intent data) {
        super.onActivityResult(requestCode, result, data);
        if (requestCode != WRITE_FILE_REQUEST) return;
        Export export = pendingExport;
        byte[] snapshot = prepared;
        resetExport();
        Uri destination = data == null ? null : data.getData();
        if (result != RESULT_OK || destination == null || export == null) {
            finishTask(say("파일 저장을 취소했어요.", "File save canceled."));
            return;
        }
        beginTask(say("선택한 위치에 .ics 파일을 저장하고 있어요.", "Saving the .ics file…"));
        worker.submit(() -> {
            try {
                byte[] content = snapshot;
                if (content == null) {
                    TimeBlocks blocks = readBlocks(export);
                    if (blocks.size() == 0 || blocks.size() > TimeBlocks.LIMIT) throw new IOException("Export changed");
                    content = blocks.toCalendar(export.zone, Instant.now()).getBytes(StandardCharsets.UTF_8);
                }
                try (OutputStream stream = getContentResolver().openOutputStream(destination, "wt")) {
                    if (stream == null) throw new IOException("Document unavailable");
                    stream.write(content);
                }
                runIfOpen(() -> finishTask(say("파일을 저장했어요. RunFlex의 캘린더에서 .ics 파일을 선택하세요.",
                    "File saved. In the RunFlex calendar, choose the .ics file to import it.")));
            } catch (IOException | RuntimeException error) { runIfOpen(this::showSaveError); }
        });
    }

    private void resetExport() {
        pendingExport = null;
        prepared = null;
    }

    private void showSaveError() {
        finishTask(say("파일을 저장하지 못했어요. 다른 저장 위치를 선택해 다시 시도하세요.",
            "Could not save the file. Try choosing a different save location."));
    }

    private void beginTask(String message) { setTask(true, message); }
    private void finishTask(String message) { setTask(false, message); }
    private void setTask(boolean active, String message) {
        busy = active;
        status.setText(message);
        updateButtons();
    }

    private void updateButtons() {
        boolean editable = !busy && pendingExport == null;
        loadButton.setEnabled(editable);
        exportButton.setEnabled(editable && list.getChildCount() > 0 && !selected.isEmpty());
        period.setEnabled(editable);
        for (int i = 0; i < list.getChildCount(); i++) list.getChildAt(i).setEnabled(editable);
    }

    private void runIfOpen(Runnable action) {
        runOnUiThread(() -> { if (!isFinishing() && !isDestroyed()) action.run(); });
    }

    @Override protected void onDestroy() {
        worker.shutdown();
        super.onDestroy();
    }
}
