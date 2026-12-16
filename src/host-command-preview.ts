import { StringDecoder } from "node:string_decoder";
import fs from "node:fs";

const BYTES_PER_KIBIBYTE = 1024;
const MAX_PREVIEW_KIBIBYTES = 50;
const MAX_PREVIEW_BYTES = MAX_PREVIEW_KIBIBYTES * BYTES_PER_KIBIBYTE;
const MAX_PREVIEW_LINES = 2_000;
const HALF_DIVISOR = 2;
const MAX_HEAD_BYTES = Math.ceil(MAX_PREVIEW_BYTES / HALF_DIVISOR);
const MAX_TAIL_BYTES = Math.floor(MAX_PREVIEW_BYTES / HALF_DIVISOR);
const MAX_HEAD_LINES = Math.ceil(MAX_PREVIEW_LINES / HALF_DIVISOR);
const MAX_TAIL_LINES = Math.floor(MAX_PREVIEW_LINES / HALF_DIVISOR);
const EXTRA_TAIL_BYTES = 3;
const DECIMAL_PLACES = 1;
const ONE_LINE = 1;
const ONE_BYTE = 1;
const STRING_START = 0;
const NO_BYTES = 0;
const NOT_FOUND = -1;
const NEWLINE_BYTE = 10;
const UTF8_CONTINUATION_MIN = 0x80;
const UTF8_CONTINUATION_MAX = 0xbf;

const readRange = (fd: number, start: number, length: number): Buffer => {
    const buffer = Buffer.alloc(length);
    let total = NO_BYTES;

    while (total < length) {
        const bytesRead = fs.readSync(fd, buffer, total, length - total, start + total);

        if (bytesRead === NO_BYTES) break;

        total += bytesRead;
    }

    return buffer.subarray(STRING_START, total);
};

const countLines = (text: string): number => {
    const lines = text.split("\n");

    return text.endsWith("\n") ? lines.length - ONE_LINE : lines.length;
};

const takeHeadLines = (text: string, maxLines: number): string => {
    if (countLines(text) <= maxLines) return text;

    return text.split("\n").slice(STRING_START, maxLines).join("\n");
};

const takeTailLines = (text: string, maxLines: number): string => {
    const content = text.endsWith("\n") ? text.slice(STRING_START, text.length - ONE_LINE) : text;
    const lines = content.split("\n");

    if (lines.length <= maxLines) return text;

    return lines.slice(lines.length - maxLines).join("\n");
};

const isContinuationByte = (byte: number): boolean => byte >= UTF8_CONTINUATION_MIN && byte <= UTF8_CONTINUATION_MAX;

const trimLeadingContinuations = (bytes: Buffer, start: number): number => {
    let index = start;

    while (index < bytes.length && isContinuationByte(bytes.at(index) ?? NO_BYTES)) {
        index += ONE_BYTE;
    }

    return index;
};

const limitHeadBytes = (text: string, maxBytes: number): string => {
    const bytes = Buffer.from(text, "utf8");

    if (bytes.length <= maxBytes) return text;

    return new StringDecoder("utf8").write(bytes.subarray(STRING_START, maxBytes));
};

const limitTailBytes = (text: string, maxBytes: number): string => {
    const bytes = Buffer.from(text, "utf8");

    if (bytes.length <= maxBytes) return text;

    const tail = bytes.subarray(bytes.length - maxBytes);

    return tail.subarray(trimLeadingContinuations(tail, STRING_START)).toString("utf8");
};

const decodeHead = (bytes: Buffer): string => {
    const bound = Math.min(bytes.length, MAX_HEAD_BYTES);

    if (bound <= NO_BYTES) return "";

    const newline = bytes.lastIndexOf(NEWLINE_BYTE, bound - ONE_BYTE);
    const content =
        newline >= Math.floor(bound / HALF_DIVISOR)
            ? bytes.subarray(STRING_START, newline + ONE_BYTE)
            : bytes.subarray(STRING_START, bound);

    const text = takeHeadLines(new StringDecoder("utf8").write(content), MAX_HEAD_LINES);

    return limitHeadBytes(text, MAX_HEAD_BYTES);
};

const decodeTail = (bytes: Buffer, minRelativeStart: number): string => {
    let relative = minRelativeStart;

    if (relative > NO_BYTES && relative < bytes.length) {
        const startsAtLine = bytes.at(relative - ONE_BYTE) === NEWLINE_BYTE;

        if (!startsAtLine) {
            const newline = bytes.indexOf(NEWLINE_BYTE, relative);
            const lineStart = newline === NOT_FOUND ? NOT_FOUND : newline + ONE_BYTE;
            const canAlignLine =
                lineStart !== NOT_FOUND && lineStart - relative < (bytes.length - relative) / HALF_DIVISOR;

            relative = canAlignLine ? lineStart : trimLeadingContinuations(bytes, relative);
        }
    }

    const text = takeTailLines(bytes.subarray(relative).toString("utf8"), MAX_TAIL_LINES);

    return limitTailBytes(text, MAX_TAIL_BYTES);
};

const formatSize = (bytes: number): string => {
    if (bytes < BYTES_PER_KIBIBYTE) {
        return bytes === ONE_BYTE ? "1 byte" : `${String(bytes)} bytes`;
    }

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

            if (countLines(wholeText) <= MAX_PREVIEW_LINES) {
                return {
                    output: wholeText,
                    truncated: false
                };
            }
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
            cut === NO_BYTES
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
