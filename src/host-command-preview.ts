import { StringDecoder } from "node:string_decoder";
import fs from "node:fs";

const STRING_START = 0;
const ONE_CHARACTER = 1;
const HALF_DIVISOR = 2;
const NOT_FOUND = -1;
const BYTES_PER_KIBIBYTE = 1024;
const MAX_PREVIEW_BYTES = 51_200;
const MAX_PREVIEW_LINES = 2_000;
const MAX_HEAD_BYTES = MAX_PREVIEW_BYTES / HALF_DIVISOR;
const MAX_TAIL_BYTES = MAX_PREVIEW_BYTES / HALF_DIVISOR;
const MAX_HEAD_LINES = MAX_PREVIEW_LINES / HALF_DIVISOR;
const MAX_TAIL_LINES = MAX_PREVIEW_LINES / HALF_DIVISOR;
const EXTRA_TAIL_BYTES = 3;
const DECIMAL_PLACES = 1;
const NEWLINE_BYTE = 10;
const UTF8_CONTINUATION_MIN = 0x80;
const UTF8_CONTINUATION_MAX = 0xbf;

const readRange = (fd: number, start: number, length: number): Buffer => {
    const buffer = Buffer.alloc(length);
    let total = STRING_START;

    while (total < length) {
        const bytesRead = fs.readSync(fd, buffer, total, length - total, start + total);

        if (bytesRead === STRING_START) break;

        total += bytesRead;
    }

    return buffer.subarray(STRING_START, total);
};

const countLines = (text: string): number =>
    text.split("\n").length - (text.endsWith("\n") ? ONE_CHARACTER : STRING_START);

const isContinuation = (byte: number | undefined): boolean =>
    typeof byte !== "undefined" && byte >= UTF8_CONTINUATION_MIN && byte <= UTF8_CONTINUATION_MAX;

const trimLeadingContinuations = (bytes: Buffer, start: number): number => {
    let index = start;

    while (index < bytes.length && isContinuation(bytes.at(index))) {
        index += ONE_CHARACTER;
    }

    return index;
};

const decodeHead = (bytes: Buffer): string => {
    const bound = Math.min(bytes.length, MAX_HEAD_BYTES);

    if (bound <= STRING_START) return "";

    const newline = bytes.lastIndexOf(NEWLINE_BYTE, bound - ONE_CHARACTER);
    const content =
        newline >= Math.floor(bound / HALF_DIVISOR)
            ? bytes.subarray(STRING_START, newline + ONE_CHARACTER)
            : bytes.subarray(STRING_START, bound);

    const decoded = new StringDecoder("utf8").write(content);
    const text =
        countLines(decoded) <= MAX_HEAD_LINES
            ? decoded
            : decoded.split("\n").slice(STRING_START, MAX_HEAD_LINES).join("\n");

    const encoded = Buffer.from(text, "utf8");

    return encoded.length <= MAX_HEAD_BYTES
        ? text
        : new StringDecoder("utf8").write(encoded.subarray(STRING_START, MAX_HEAD_BYTES));
};

const decodeTail = (bytes: Buffer, minRelativeStart: number): string => {
    let relative = minRelativeStart;

    if (relative > STRING_START && relative < bytes.length) {
        const startsAtLine = bytes.at(relative - ONE_CHARACTER) === NEWLINE_BYTE;

        if (!startsAtLine) {
            const newline = bytes.indexOf(NEWLINE_BYTE, relative);
            const lineStart = newline === NOT_FOUND ? NOT_FOUND : newline + ONE_CHARACTER;
            const canAlignLine =
                lineStart !== NOT_FOUND && lineStart - relative < (bytes.length - relative) / HALF_DIVISOR;

            relative = canAlignLine ? lineStart : trimLeadingContinuations(bytes, relative);
        }
    }

    const decoded = bytes.subarray(relative).toString("utf8");
    const content = decoded.endsWith("\n") ? decoded.slice(STRING_START, decoded.length - ONE_CHARACTER) : decoded;
    const lines = content.split("\n");
    const text = lines.length <= MAX_TAIL_LINES ? decoded : lines.slice(lines.length - MAX_TAIL_LINES).join("\n");
    const encoded = Buffer.from(text, "utf8");

    if (encoded.length <= MAX_TAIL_BYTES) return text;

    const tail = encoded.subarray(encoded.length - MAX_TAIL_BYTES);

    return tail.subarray(trimLeadingContinuations(tail, STRING_START)).toString("utf8");
};

const formatSize = (bytes: number): string => {
    if (bytes < BYTES_PER_KIBIBYTE) return bytes === ONE_CHARACTER ? "1 byte" : `${String(bytes)} bytes`;

    const kb = bytes / BYTES_PER_KIBIBYTE;

    return kb >= BYTES_PER_KIBIBYTE
        ? `${(kb / BYTES_PER_KIBIBYTE).toFixed(DECIMAL_PLACES)} MB`
        : `${String(Math.round(kb))} KB`;
};

const readCommandOutput = (outputPath: string): { output: string; truncated: boolean } => {
    const fd = fs.openSync(outputPath, "r");

    try {
        const fileSize = fs.fstatSync(fd).size;
        const whole = fileSize <= MAX_PREVIEW_BYTES ? readRange(fd, STRING_START, fileSize) : null;

        if (whole !== null) {
            const wholeText = whole.toString("utf8");

            if (countLines(wholeText) <= MAX_PREVIEW_LINES) return { output: wholeText, truncated: false };
        }

        const headBytes = readRange(fd, STRING_START, Math.min(fileSize, MAX_HEAD_BYTES));
        const tailFrom = Math.max(STRING_START, fileSize - MAX_TAIL_BYTES - EXTRA_TAIL_BYTES);
        const tailBytes = readRange(fd, tailFrom, fileSize - tailFrom);
        const tailMinRelative = Math.max(STRING_START, fileSize - MAX_TAIL_BYTES) - tailFrom;
        const headText = decodeHead(headBytes).replace(/\r?\n$/u, "");
        const tailText = decodeTail(tailBytes, tailMinRelative).replace(/\r?\n$/u, "");
        const cut = Math.max(
            STRING_START,
            fileSize - Buffer.byteLength(headText, "utf8") - Buffer.byteLength(tailText, "utf8")
        );

        const note =
            cut === STRING_START
                ? `[output truncated; full output saved to ${outputPath}]`
                : `[${formatSize(cut)} cut; full output saved to ${outputPath}]`;

        const output = [headText, note, tailText].filter((part) => part !== "").join("\n\n");

        return {
            output,
            truncated: true
        };
    } finally {
        fs.closeSync(fd);
    }
};

export { readCommandOutput };
