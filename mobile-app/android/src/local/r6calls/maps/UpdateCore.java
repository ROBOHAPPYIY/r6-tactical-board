package local.r6calls.maps;

import java.io.BufferedInputStream;
import java.io.BufferedReader;
import java.io.BufferedWriter;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.OutputStreamWriter;
import java.io.PushbackReader;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.TimeUnit;
import java.util.function.LongSupplier;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.xml.parsers.SAXParserFactory;
import javax.xml.transform.OutputKeys;
import javax.xml.transform.TransformerFactory;
import javax.xml.transform.sax.SAXTransformerFactory;
import javax.xml.transform.sax.TransformerHandler;
import javax.xml.transform.stream.StreamResult;
import org.xml.sax.Attributes;
import org.xml.sax.InputSource;
import org.xml.sax.SAXException;
import org.xml.sax.XMLReader;
import org.xml.sax.helpers.DefaultHandler;
import org.xml.sax.helpers.XMLFilterImpl;

/** Streaming, Android-independent validation and bounded file operations. */
final class UpdateCore {
    static final long MAX_SVG_BYTES = 128L * 1024 * 1024;
    static final String REMOTE_HOST = "www.r6calls.com";
    private static final Pattern SAFE_ID = Pattern.compile("[a-z0-9][a-z0-9_-]{0,63}");
    private static final Pattern FLOOR = Pattern.compile("Floor (-?\\d+)");
    private static final Pattern CSS_URL = Pattern.compile("url\\s*\\(\\s*(['\"]?)(.*?)\\1\\s*\\)", Pattern.CASE_INSENSITIVE);
    static final class SvgInfo {
        double[] viewBox;
        final List<Integer> floors = new ArrayList<>();
    }
    interface ImageConverter { String convert(String dataUri); }
    static boolean validId(String id) { return id != null && SAFE_ID.matcher(id).matches(); }
    static boolean allowedUrl(URL url) {
        return "https".equals(url.getProtocol()) && REMOTE_HOST.equals(url.getHost())
            && (url.getPort() == -1 || url.getPort() == 443) && url.getUserInfo() == null;
    }
    interface ReadTimeout { void check(int received) throws IOException; }
    static ReadTimeout fixedDeadline(long deadline) {
        return received -> {
            if (System.currentTimeMillis() > deadline) throw new IOException("下载超时，原地图已保留，请稍后重试");
        };
    }
    static final class TransferTimeout implements ReadTimeout {
        static final class Expired extends IOException {
            Expired() { super("下载超时，原有资料已保留，请稍后重试"); }
        }
        private final long idleNanos;
        private final LongSupplier nanoClock;
        private long lastProgress;

        TransferTimeout(long idleMillis) { this(idleMillis, System::nanoTime); }
        TransferTimeout(long idleMillis, LongSupplier nanoClock) {
            this.idleNanos = TimeUnit.MILLISECONDS.toNanos(idleMillis);
            this.nanoClock = nanoClock;
            lastProgress = nanoClock.getAsLong();
        }
        @Override public void check(int received) throws IOException {
            long now = nanoClock.getAsLong();
            if (now - lastProgress >= idleNanos) throw new Expired();
            if (received > 0) lastProgress = now;
        }
    }
    static long copyBounded(InputStream input, OutputStream output, long limit, long deadline) throws IOException {
        return copyBounded(input, output, limit, fixedDeadline(deadline));
    }
    static long copyBounded(InputStream input, OutputStream output, long limit, ReadTimeout timeout) throws IOException {
        byte[] buffer = new byte[32768]; long total = 0; int length;
        while ((length = input.read(buffer)) != -1) {
            total += length;
            if (total > limit) throw new IOException("地图文件超出允许大小，原地图已保留");
            timeout.check(length);
            output.write(buffer, 0, length);
        }
        return total;
    }
    static String hash(File file) throws IOException {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] buffer = new byte[32768]; int size;
            try (InputStream stream = new BufferedInputStream(new FileInputStream(file))) {
                while ((size = stream.read(buffer)) != -1) digest.update(buffer, 0, size);
            }
            StringBuilder hex = new StringBuilder(64);
            for (byte value : digest.digest()) hex.append(String.format(Locale.ROOT, "%02x", value & 255));
            return hex.toString();
        } catch (java.security.NoSuchAlgorithmException error) { throw new IOException(error); }
    }
    private static void scanForbiddenDeclarations(File file) throws IOException {
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(new FileInputStream(file), StandardCharsets.UTF_8))) {
            char[] chunk = new char[32768]; String tail = ""; int size;
            while ((size = reader.read(chunk)) != -1) {
                String text = tail + new String(chunk, 0, size), lower = text.toLowerCase(Locale.ROOT);
                if (text.indexOf('\u0000') >= 0 || lower.contains("<!doctype") || lower.contains("<!entity") || lower.contains("<?xml-stylesheet")) throw new IOException("地图包含不支持的 XML 声明");
                tail = text.substring(Math.max(0, text.length() - 32));
            }
        }
    }
    private static void reference(String value) throws SAXException {
        String text = value.trim();
        if (text.isEmpty() || text.startsWith("#")) return;
        if (text.matches("(?is)data:image/(?:png|jpeg|jpg|webp|gif);base64,[a-z0-9+/=\\s]+")) return;
        throw new SAXException("地图包含未内置的外部资源");
    }
    private static void css(String value) throws SAXException {
        String lower = value.toLowerCase(Locale.ROOT);
        if (lower.contains("@import") || lower.contains("javascript:") || lower.contains("expression(") || lower.contains("-moz-binding")) throw new SAXException("地图包含不支持的样式");
        Matcher matcher = CSS_URL.matcher(value);
        while (matcher.find()) reference(matcher.group(2));
        // CSS escapes could disguise a URL or an import. They are unnecessary
        // in the source maps and are refused rather than decoded ambiguously.
        if (value.indexOf('\\') >= 0) throw new SAXException("地图包含不支持的转义样式");
    }
    static SvgInfo validateSvg(File file) throws IOException {
        if (file.length() < 100 || file.length() > MAX_SVG_BYTES) throw new IOException("地图文件大小无效");
        scanForbiddenDeclarations(file);
        final SvgInfo info = new SvgInfo();
        try {
            SAXParserFactory factory = SAXParserFactory.newInstance();
            factory.setNamespaceAware(true);
            XMLReader reader = factory.newSAXParser().getXMLReader();
            for (String feature : new String[] { "http://xml.org/sax/features/external-general-entities", "http://xml.org/sax/features/external-parameter-entities", "http://apache.org/xml/features/nonvalidating/load-external-dtd" }) {
                try { reader.setFeature(feature, false); } catch (SAXException unsupported) { /* Raw declaration scan and resolver remain mandatory. */ }
            }
            reader.setEntityResolver((publicId, systemId) -> { throw new SAXException("不允许外部 XML 实体"); });
            DefaultHandler handler = new DefaultHandler() {
                int depth, count, styleDepth = -1; StringBuilder style;
                @Override public void processingInstruction(String target, String data) throws SAXException { throw new SAXException("不允许地图处理指令"); }
                @Override public void startElement(String uri, String local, String qName, Attributes attributes) throws SAXException {
                    String name = (local.isEmpty() ? qName : local).toLowerCase(Locale.ROOT);
                    if (++depth > 256 || ++count > 500000) throw new SAXException("地图结构过于复杂");
                    if (depth == 1) {
                        if (!"svg".equals(name) || !"http://www.w3.org/2000/svg".equals(uri)) throw new SAXException("地图缺少标准 SVG 根元素");
                        String box = attributes.getValue("viewBox");
                        if (box == null) throw new SAXException("地图缺少 viewBox");
                        String[] parts = box.trim().split("[\\s,]+");
                        if (parts.length != 4) throw new SAXException("地图坐标无效");
                        info.viewBox = new double[4];
                        try { for (int index = 0; index < 4; index++) { info.viewBox[index] = Double.parseDouble(parts[index]); if (Double.isNaN(info.viewBox[index]) || Double.isInfinite(info.viewBox[index]) || Math.abs(info.viewBox[index]) > 10000000) throw new NumberFormatException(); } }
                        catch (NumberFormatException error) { throw new SAXException("地图坐标无效"); }
                        if (info.viewBox[2] <= 0 || info.viewBox[3] <= 0) throw new SAXException("地图尺寸无效");
                    }
                    if (name.equals("script") || name.equals("foreignobject") || name.equals("iframe") || name.equals("object") || name.equals("embed") || name.equals("set") || name.startsWith("animate") || name.equals("discard")) throw new SAXException("地图包含不支持的活动内容");
                    if (attributes.getLength() > 200) throw new SAXException("地图属性过多");
                    for (int index = 0; index < attributes.getLength(); index++) {
                        String attr = attributes.getLocalName(index); if (attr.isEmpty()) attr = attributes.getQName(index);
                        attr = attr.toLowerCase(Locale.ROOT); String value = attributes.getValue(index);
                        if (attr.startsWith("on") || attr.equals("base")) throw new SAXException("地图包含不支持的事件或地址");
                        if (attr.equals("href") || attr.equals("src")) reference(value);
                        else if (attr.equals("style") || value.toLowerCase(Locale.ROOT).contains("url")) css(value);
                    }
                    if (name.equals("g")) {
                        String id = attributes.getValue("id"); Matcher floor = FLOOR.matcher(id == null ? "" : id);
                        if (floor.matches()) {
                            int number;
                            try { number = Integer.parseInt(floor.group(1)); } catch (NumberFormatException error) { throw new SAXException("楼层编号无效"); }
                            if (number < -10 || number > 30 || info.floors.contains(number)) throw new SAXException("地图楼层编号无效或重复");
                            info.floors.add(number);
                        }
                    }
                    if (name.equals("style")) { styleDepth = depth; style = new StringBuilder(); }
                }
                @Override public void characters(char[] chars, int start, int length) throws SAXException {
                    if (style != null) { if (style.length() + length > 1048576) throw new SAXException("地图样式过长"); style.append(chars, start, length); }
                }
                @Override public void endElement(String uri, String local, String qName) throws SAXException {
                    if (depth == styleDepth) { css(style.toString()); style = null; styleDepth = -1; }
                    depth--;
                }
                @Override public void error(org.xml.sax.SAXParseException error) throws SAXException { throw error; }
                @Override public void fatalError(org.xml.sax.SAXParseException error) throws SAXException { throw error; }
            };
            reader.setContentHandler(handler); reader.setErrorHandler(handler);
            try (InputStream stream = new BufferedInputStream(new FileInputStream(file))) { reader.parse(new InputSource(stream)); }
            Collections.sort(info.floors);
            return info;
        } catch (Exception error) {
            if (error instanceof IOException) throw (IOException)error;
            throw new IOException("地图格式校验失败：" + safeMessage(error), error);
        }
    }
    static String safeMessage(Throwable error) {
        String message = error.getMessage(); return message == null || message.length() > 240 ? "数据不可用" : message;
    }
    /** Serialize SVG events only: XML declarations, BOM and comments outside
     * the root must not turn a valid native install into an unreadable JS map.
     * SAX keeps CDATA/text semantics, so a literal </svg> inside text is safe. */
    static void canonicalizeSvg(File source, File destination) throws IOException {
        try (InputStream input = new BufferedInputStream(new FileInputStream(source)); FileOutputStream output = new FileOutputStream(destination)) {
            SAXParserFactory factory = SAXParserFactory.newInstance(); factory.setNamespaceAware(true);
            XMLReader reader = factory.newSAXParser().getXMLReader();
            for (String feature : new String[] { "http://xml.org/sax/features/external-general-entities", "http://xml.org/sax/features/external-parameter-entities", "http://apache.org/xml/features/nonvalidating/load-external-dtd" }) {
                try { reader.setFeature(feature, false); } catch (SAXException unsupported) { /* Source has already passed mandatory validation. */ }
            }
            reader.setEntityResolver((publicId, systemId) -> { throw new SAXException("不允许外部 XML 实体"); });
            XMLFilterImpl filter = new XMLFilterImpl(reader) {
                int depth;
                @Override public void startElement(String uri, String local, String qualified, Attributes attributes) throws SAXException { depth++; super.startElement(uri, local, qualified, attributes); }
                @Override public void endElement(String uri, String local, String qualified) throws SAXException { super.endElement(uri, local, qualified); depth--; }
                @Override public void characters(char[] chars, int start, int length) throws SAXException { if (depth > 0) super.characters(chars, start, length); }
                @Override public void ignorableWhitespace(char[] chars, int start, int length) throws SAXException { if (depth > 0) super.ignorableWhitespace(chars, start, length); }
                @Override public void processingInstruction(String target, String data) throws SAXException { throw new SAXException("不允许地图处理指令"); }
            };
            TransformerHandler handler = ((SAXTransformerFactory)TransformerFactory.newInstance()).newTransformerHandler();
            handler.getTransformer().setOutputProperty(OutputKeys.OMIT_XML_DECLARATION, "yes");
            handler.getTransformer().setOutputProperty(OutputKeys.ENCODING, "UTF-8");
            handler.setResult(new StreamResult(output)); filter.setContentHandler(handler); filter.parse(new InputSource(input)); output.getFD().sync();
        } catch (Exception error) { throw new IOException("地图格式转换失败：" + safeMessage(error), error); }
    }
    /** Only one embedded image is held at a time; overlarge images are copied. */
    static void optimizeImages(File source, File destination, ImageConverter converter) throws IOException {
        final String prefix = "data:image/"; final int limit = 16 * 1024 * 1024;
        try (PushbackReader reader = new PushbackReader(new BufferedReader(new InputStreamReader(new FileInputStream(source), StandardCharsets.UTF_8), 32768), prefix.length());
                FileOutputStream file = new FileOutputStream(destination);
                BufferedWriter writer = new BufferedWriter(new OutputStreamWriter(file, StandardCharsets.UTF_8), 32768)) {
            int character;
            while ((character = reader.read()) != -1) {
                if (character != 'd') { writer.write(character); continue; }
                char[] following = new char[prefix.length() - 1]; int got = 0, next;
                while (got < following.length && (next = reader.read()) != -1) following[got++] = (char)next;
                if (got != following.length || !prefix.substring(1).equals(new String(following))) { writer.write('d'); if (got > 0) reader.unread(following, 0, got); continue; }
                StringBuilder image = new StringBuilder(prefix); boolean overflow = false;
                while ((character = reader.read()) != -1 && character != '\'' && character != '"' && character != ')') {
                    if (!overflow) {
                        image.append((char)character);
                        if (image.length() >= limit) { writer.write(image.toString()); image.setLength(0); overflow = true; }
                    } else writer.write(character);
                }
                if (!overflow) {
                    String original = image.toString(), replacement = null;
                    if (original.startsWith("data:image/png;base64,") || original.startsWith("data:image/jpeg;base64,") || original.startsWith("data:image/jpg;base64,")) replacement = converter.convert(original);
                    writer.write(replacement == null ? original : replacement);
                }
                if (character != -1) writer.write(character);
            }
            writer.flush(); file.getFD().sync();
        }
    }
}
