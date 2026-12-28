package io.github.lucascam999.herpfinder;

import android.net.Uri;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.Iterator;

/**
 * A second copy of the walks and settings, on the phone only (src/phone-copy.js).
 * The web view can take a minute to put what a page saves on disk, and Android
 * may close the app before that. Here each save is on disk within a second or
 * two. One file a setting, and a count of the saves, which is written last.
 */
@CapacitorPlugin(name = "Kept")
public class KeptPlugin extends Plugin {

    /** Android brought the app back after dropping it. The person did not open it afresh. */
    static boolean dropped = false;

    private File file(String name) throws IOException {
        File dir = new File(getContext().getNoBackupFilesDir(), "kept");
        Files.createDirectories(dir.toPath());
        return new File(dir, name);
    }

    private void write(String name, String text) throws IOException {
        File half = file("half");
        Files.write(half.toPath(), text.getBytes(StandardCharsets.UTF_8));
        Files.move(half.toPath(), file(name).toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
    }

    private String text(File file) throws IOException {
        return new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8);
    }

    /** { count, values }: a null value takes that one away. */
    @PluginMethod
    public void keep(PluginCall call) {
        JSObject values = call.getObject("values", new JSObject());
        try {
            for (Iterator<String> keys = values.keys(); keys.hasNext();) {
                String key = keys.next();
                String name = "v-" + Uri.encode(key);
                if (values.isNull(key)) Files.deleteIfExists(file(name).toPath());
                else write(name, values.getString(key));
            }
            write("count", String.valueOf(call.getInt("count", 0)));
            call.resolve();
        } catch (IOException e) {
            call.reject("Could not keep a copy", e);
        }
    }

    /** { count, values, dropped }. The values only when this copy is newer than the page's own. */
    @PluginMethod
    public void read(PluginCall call) {
        JSObject answer = new JSObject();
        JSObject values = new JSObject();
        answer.put("dropped", dropped);
        dropped = false;
        try {
            int count = file("count").exists() ? Integer.parseInt(text(file("count"))) : 0;
            answer.put("count", count);
            if (count > call.getInt("count", 0)) {
                for (File f : file("").listFiles()) {
                    if (f.getName().startsWith("v-")) values.put(Uri.decode(f.getName().substring(2)), text(f));
                }
            }
            answer.put("values", values);
            call.resolve(answer);
        } catch (IOException | NumberFormatException e) {
            call.reject("Could not read the copy", e);
        }
    }
}
