import { describe, it, expect } from "vitest";

import { DicomParseError, DICOM_FATAL_CODES, OFFSET_FRAMES } from "../../src/parser/errors.js";

describe("DICOM_FATAL_CODES", () => {
  it("has four structural codes and three for a caller's mistake", () => {
    expect(Object.keys(DICOM_FATAL_CODES)).toHaveLength(7);
    expect(DICOM_FATAL_CODES.DICOM_INVALID_OPTION).toBe("DICOM_INVALID_OPTION");
    expect(DICOM_FATAL_CODES.DICOM_INVALID_SOURCE).toBe("DICOM_INVALID_SOURCE");
    expect(DICOM_FATAL_CODES.DICOM_HEADER_LIMIT_REACHED).toBe("DICOM_HEADER_LIMIT_REACHED");
  });

  it("contains the four structural fatal codes verbatim, each with the DICOM_ prefix", () => {
    expect(DICOM_FATAL_CODES.DICOM_NOT_PART_10).toBe("DICOM_NOT_PART_10");
    expect(DICOM_FATAL_CODES.DICOM_INVALID_FILE_META).toBe("DICOM_INVALID_FILE_META");
    expect(DICOM_FATAL_CODES.DICOM_UNSUPPORTED_TRANSFER_SYNTAX).toBe(
      "DICOM_UNSUPPORTED_TRANSFER_SYNTAX",
    );
    expect(DICOM_FATAL_CODES.DICOM_EMPTY_INPUT).toBe("DICOM_EMPTY_INPUT");
  });
});

describe("DicomParseError", () => {
  it("carries code, byteOffset, offsetFrame, contextPath after construction", () => {
    const err = new DicomParseError(
      DICOM_FATAL_CODES.DICOM_NOT_PART_10,
      "no DICM magic",
      0,
      OFFSET_FRAMES.INPUT,
    );
    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(DicomParseError);
    expect(err.name).toBe("DicomParseError");
    expect(err.code).toBe(DICOM_FATAL_CODES.DICOM_NOT_PART_10);
    expect(err.byteOffset).toBe(0);
    expect(err.offsetFrame).toBe(OFFSET_FRAMES.INPUT);
    // Deprecated, and empty on every error: no error carries a byte of the input.
    expect(err.snippet).toBe("");
    expect(err.contextPath).toBeUndefined();
  });

  it("formats Error.message as `[CODE] msg (offset=N frame=F)` (CONTEXT specifics §)", () => {
    const err = new DicomParseError(
      DICOM_FATAL_CODES.DICOM_NOT_PART_10,
      "no DICM magic",
      0,
      OFFSET_FRAMES.INPUT,
    );
    expect(err.message.startsWith("[DICOM_NOT_PART_10] no DICM magic (offset=0 frame=input)")).toBe(
      true,
    );
  });

  it("puts the frame in the message, because a logged offset is the whole risk", () => {
    // The tenth instance of a diagnostic that could carry a value from the file: `byteOffset` was
    // the sole locator and no field named its coordinate system, so a consumer
    // logging `err.message` and indexing its own buffer by that number was, in
    // a Sequence Item, reading somebody else's element. A field alone would not
    // have reached the most common consumption path.
    const err = new DicomParseError(
      DICOM_FATAL_CODES.DICOM_INVALID_FILE_META,
      "an element declares too much",
      24,
      OFFSET_FRAMES.VALUE_SLICE,
    );
    expect(err.offsetFrame).toBe("value-slice");
    expect(err.message).toContain("(offset=24 frame=value-slice)");
    // ...and the frame's ORIGIN is not published anywhere on the error, which is
    // the deliberate half: the distance between two frames is a declared Value
    // Length off the wire.
    expect(Object.keys(err)).not.toContain("frameStart");
    expect(err.message).not.toMatch(/frameStart|frameOffset|absolute/u);
  });

  it("appends `… in path/segments` when contextPath is provided", () => {
    const err = new DicomParseError(
      DICOM_FATAL_CODES.DICOM_INVALID_FILE_META,
      "missing TS UID",
      132,
      OFFSET_FRAMES.INPUT,
      ["0040A730", "0", "00080100"],
    );
    expect(err.message).toContain("… in 0040A730/0/00080100");
    expect(err.contextPath).toEqual(["0040A730", "0", "00080100"]);
  });

  it("does not append `… in …` when contextPath is empty array", () => {
    const err = new DicomParseError(
      DICOM_FATAL_CODES.DICOM_EMPTY_INPUT,
      "input is empty",
      0,
      OFFSET_FRAMES.INPUT,
      [],
    );
    expect(err.message).not.toContain("… in");
  });
});
