import java.lang.reflect.*;
import java.util.*;

/* Dump packageName -> base64(app label) pour TF Companion.
   Compile sans android.jar : tout passe par reflection. */
public class TfLabels {
    public static void main(String[] args) {
        try {
            Class<?> at = Class.forName("android.app.ActivityThread");
            Object thread = at.getMethod("currentActivityThread").invoke(null);
            if (thread == null) thread = at.getMethod("systemMain").invoke(null);
            Object ctx = at.getMethod("getSystemContext").invoke(thread);

            Class<?> pmClass = Class.forName("android.content.pm.PackageManager");
            Class<?> appInfoClass = Class.forName("android.content.pm.ApplicationInfo");
            Object pm = ctx.getClass().getMethod("getPackageManager").invoke(ctx);

            Method getInstalledApplications = pmClass.getMethod("getInstalledApplications", int.class);
            Method getApplicationLabel = pmClass.getMethod("getApplicationLabel", appInfoClass);
            Field pkgField = appInfoClass.getField("packageName");

            List<?> apps = (List<?>) getInstalledApplications.invoke(pm, 0);
            Base64.Encoder enc = Base64.getEncoder();
            StringBuilder sb = new StringBuilder();
            for (Object ai : apps) {
                try {
                    String pkg = (String) pkgField.get(ai);
                    if (pkg == null) continue;
                    CharSequence label = (CharSequence) getApplicationLabel.invoke(pm, ai);
                    String l = (label == null ? pkg : label.toString());
                    sb.append(pkg).append('\t')
                      .append(enc.encodeToString(l.getBytes("UTF-8"))).append('\n');
                } catch (Throwable ignored) {}
            }
            System.out.print(sb);
            System.out.flush();
        } catch (Throwable t) {
            System.err.println("TFLABEL_ERR " + t);
            System.exit(1);
        }
    }
}
