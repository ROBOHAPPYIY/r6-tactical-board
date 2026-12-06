package local.r6calls.maps;

import java.io.BufferedInputStream;
import java.io.DataInputStream;
import java.io.EOFException;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.util.zip.CRC32;

/** Bounded PNG validation without allocating a decoded bitmap. */
final class ImageExportCore {
    static final long MAX_BYTES = 128L * 1024 * 1024;
    static final long MAX_PIXELS = 24L * 1024 * 1024;
    static final int MAX_SIDE = 8192;
    static final int MAX_BASE64 = 131072;
    private static final long SIGNATURE = 0x89504e470d0a1a0aL;

    static void dimensions(int width, int height, long bytes) throws IOException {
        if (width < 1 || height < 1 || width > MAX_SIDE || height > MAX_SIDE
                || (long)width * height > MAX_PIXELS) throw new IOException("图片尺寸超出限制，请降低导出精度");
        if (bytes < 57 || bytes > MAX_BYTES) throw new IOException("PNG 文件大小超出限制");
    }

    static String filename(String requested) throws IOException {
        if (requested == null || requested.length() < 1 || requested.length() > 120
                || requested.indexOf('/') >= 0 || requested.indexOf('\\') >= 0
                || requested.indexOf(':') >= 0 || requested.indexOf("..") >= 0
                || !requested.endsWith(".png")) throw new IOException("导出文件名无效");
        for (int i = 0; i < requested.length(); i++) {
            char c = requested.charAt(i);
            if (c < 32 || c == 127 || "<>\"|?*".indexOf(c) >= 0) throw new IOException("导出文件名无效");
        }
        return requested;
    }

    static void base64(String value) throws IOException {
        if (value == null || value.length() == 0 || value.length() > MAX_BASE64 || value.length() % 4 != 0)
            throw new IOException("图片数据分块无效");
        int padding = 0;
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            if (c == '=') { padding++; if (i < value.length() - 2 || padding > 2) throw new IOException("图片数据编码无效"); }
            else if (padding > 0 || !(c >= 'A' && c <= 'Z' || c >= 'a' && c <= 'z'
                    || c >= '0' && c <= '9' || c == '+' || c == '/')) throw new IOException("图片数据编码无效");
        }
    }

    static void validatePng(File file, int expectedWidth, int expectedHeight, long expectedBytes) throws IOException {
        dimensions(expectedWidth, expectedHeight, expectedBytes);
        if (file.length() != expectedBytes) throw new IOException("图片传输不完整，请重新导出");
        try (DataInputStream input = new DataInputStream(new BufferedInputStream(new FileInputStream(file), 65536))) {
            if (input.readLong() != SIGNATURE) throw new IOException("仅允许导出 PNG 图片");
            boolean header = false, image = false, imageEnded = false;
            long imageBytes = 0, position = 8;
            byte[] buffer = new byte[65536];
            while (true) {
                long length = input.readInt() & 0xffffffffL;
                int type = input.readInt();
                position += 12;
                if (length > MAX_BYTES || position + length > expectedBytes) throw new IOException("PNG 数据长度无效");
                if (!header && (type != 0x49484452 || length != 13)) throw new IOException("PNG 缺少尺寸信息");
                if (header && type == 0x49484452) throw new IOException("PNG 尺寸信息重复");
                // Only standard chunks needed by browser canvas PNG output.
                // Do not accept executable/custom trailing payloads or APNG frames.
                if (type != 0x49484452 && type != 0x504c5445 && type != 0x49444154 && type != 0x49454e44
                        && type != 0x73524742 && type != 0x67414d41 && type != 0x6348524d
                        && type != 0x70485973 && type != 0x74524e53 && type != 0x69434350)
                    throw new IOException("PNG 包含不支持的数据块");
                if (type == 0x49444154) {
                    if (imageEnded) throw new IOException("PNG 图像数据顺序无效");
                    image = true; imageBytes += length;
                } else if (image) imageEnded = true;
                CRC32 crc = new CRC32();
                for (int shift = 24; shift >= 0; shift -= 8) crc.update((type >>> shift) & 255);
                long remaining = length;
                while (remaining > 0) {
                    int count = (int)Math.min(buffer.length, remaining);
                    input.readFully(buffer, 0, count); crc.update(buffer, 0, count); remaining -= count;
                    if (!header) {
                        int width = integer(buffer, 0), height = integer(buffer, 4);
                        if (width != expectedWidth || height != expectedHeight) throw new IOException("PNG 实际尺寸与导出设置不同");
                        int depth = buffer[8] & 255, color = buffer[9] & 255;
                        if (!(depth == 8 || depth == 16) || !(color == 0 || color == 2 || color == 4 || color == 6)
                                || buffer[10] != 0 || buffer[11] != 0 || buffer[12] != 0)
                            throw new IOException("PNG 图像格式不受支持");
                    }
                }
                if ((input.readInt() & 0xffffffffL) != crc.getValue()) throw new IOException("PNG 校验失败，图片数据可能已损坏");
                position += length; header = true;
                if (type == 0x49454e44) {
                    if (length != 0 || !image || imageBytes == 0 || position != expectedBytes || input.read() != -1)
                        throw new IOException("PNG 图片结尾无效");
                    return;
                }
            }
        } catch (EOFException error) { throw new IOException("PNG 图片不完整", error); }
    }

    private static int integer(byte[] data, int offset) {
        return (data[offset] & 255) << 24 | (data[offset + 1] & 255) << 16
            | (data[offset + 2] & 255) << 8 | data[offset + 3] & 255;
    }
}
