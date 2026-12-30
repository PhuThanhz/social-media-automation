package com.autopost.saas.util;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Mã bài Threads: cùng một bài nhưng threads.net / threads.com / có tham số chia sẻ vẫn ra một mã. */
public final class ThreadsPostIds {

    private static final Pattern POST = Pattern.compile("(?i:threads\\.(?:net|com))/(?:@[^/?#]+/)?(?:post|t)/([A-Za-z0-9_-]+)");

    private ThreadsPostIds() {}

    /** null nếu không phải link một bài Threads. */
    public static String code(String url) {
        if (url == null) return null;
        Matcher m = POST.matcher(url);
        return m.find() ? m.group(1) : null;
    }
}
