# AndroidX WebKit calls the WebView provider through these named proxy interfaces.
-keep interface org.chromium.support_lib_boundary.** { *; }
-keepclassmembers class * implements org.chromium.support_lib_boundary.** { public *; }
