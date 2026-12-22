package com.autopost.saas.service;

/** Một đợt link gửi vào kho (Telegram / dán tay) đã lấy xong nội dung → bot nhắn tổng kết cho chat đã gửi. */
public record TelegramBatchDoneEvent(String batchId, Long chatId, String laneName, int total, int ok, int failed) {
}
