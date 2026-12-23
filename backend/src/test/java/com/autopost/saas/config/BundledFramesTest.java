package com.autopost.saas.config;

import org.junit.jupiter.api.Test;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.junit.jupiter.api.Assertions.*;

/** Khung có sẵn trong Studio phải trỏ tới ảnh đóng gói trong app, không trỏ tới file trên máy người viết. */
class BundledFramesTest {

    @Test
    void everyBuiltInFrameImageIsPackaged() throws Exception {
        String studio = Files.readString(Path.of("../frontend/src/pages/NewsCardStudio.tsx"));
        assertFalse(studio.contains("localhost:8081/uploads"), "Còn khung trỏ vào uploads của một máy cụ thể");

        List<String> files = new ArrayList<>();
        Matcher m = Pattern.compile("bundledFrame\\('([^']+)'\\)").matcher(studio);
        while (m.find()) files.add(m.group(1));
        assertTrue(files.size() >= 31, "Thiếu khung có sẵn: " + files.size());
        for (String f : files) {
            assertNotNull(getClass().getResource("/bundled-uploads/frames/" + f), "Thiếu ảnh " + f);
        }
    }
}
