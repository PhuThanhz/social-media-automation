package com.autopost.saas.service.ai;

/**
 * Nhà cung cấp AI đang chọn cho 1 lần gọi.
 * provider: gemini | openai | anthropic | compatible (endpoint chuẩn OpenAI: OpenRouter, DeepSeek, Groq, Ollama...).
 * key có thể chứa nhiều key (xuống dòng / dấu phẩy) — key lỗi/hết lượt thì thử key sau.
 */
public record AiProviderConfig(String provider, String model, String baseUrl, String key) {

    public static final String GEMINI = "gemini";
    public static final String OPENAI = "openai";
    public static final String ANTHROPIC = "anthropic";
    public static final String COMPATIBLE = "compatible";

    public boolean isGemini() {
        return provider == null || provider.isBlank() || GEMINI.equalsIgnoreCase(provider);
    }

    public String label() {
        return switch (provider == null ? "" : provider.toLowerCase()) {
            case OPENAI -> "OpenAI";
            case ANTHROPIC -> "Claude";
            case COMPATIBLE -> "API tương thích OpenAI";
            default -> "Gemini";
        };
    }
}
