// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Fuzzing target: the functions in dynamic/worker/src/lib/sanitize.js that
// take untrusted outside text (firewall paths and user-agents, cf-*
// headers). "Doesn't throw" is not enough — these functions are regexes over
// strings and almost never throw. Every output is checked against the
// contract the function promises; a violation throws and libFuzzer reports
// it as a crash, with the input that reproduces it. The known vectors stay
// in dynamic/worker/test/logic.test.mjs (node --test); this looks for what
// those vectors did not anticipate.
import {
	sanitizeText,
	escapeHtml,
	normalizeCountry,
	normalizeAsn,
} from "../../dynamic/worker/src/lib/sanitize.js";

/** Throws with the input and output when a contract property fails. */
function check(ok, what, input, output) {
	if (!ok) {
		throw new Error(
			`${what}: input=${JSON.stringify(input)} output=${JSON.stringify(output)}`,
		);
	}
}

/** Inverse of escapeHtml (reverse order: &amp; last). */
function unescapeHtml(s) {
	return s
		.replaceAll("&#39;", "'")
		.replaceAll("&quot;", '"')
		.replaceAll("&gt;", ">")
		.replaceAll("&lt;", "<")
		.replaceAll("&amp;", "&");
}

/**
 * @param { Buffer } data
 */
export function fuzz(data) {
	if (data.length === 0) return;
	// 1st byte → maxLen in [1, 256], independent of the text (it used to be
	// data.length % 200, coupled to the input size). Callers use 24..160;
	// 0 or negative is not valid use and is outside the contract.
	const maxLen = data[0] + 1;
	const text = data.subarray(1).toString("utf8");

	// sanitizeText: plain text, never markup, never longer than maxLen.
	const plain = sanitizeText(text, maxLen);
	check(!/[<>]/.test(plain), "sanitizeText left < or >", text, plain);
	check(!/[\x00-\x1F\x7F-\x9F]/.test(plain), "sanitizeText left a C0/DEL/C1 control", text, plain);
	check(
		!/[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/.test(plain),
		"sanitizeText left a bidi control",
		text,
		plain,
	);
	check(plain.isWellFormed(), "sanitizeText returned malformed UTF-16", text, plain);
	check(plain.length <= maxLen, `sanitizeText exceeded maxLen=${maxLen}`, text, plain);
	check(!/\s\s/.test(plain), "sanitizeText left consecutive spaces", text, plain);
	check(plain === plain.trimStart(), "sanitizeText left a leading space", text, plain);

	// escapeHtml: none of the five characters is left raw, every & opens one
	// of the five entities, and the escape is reversible (no double escaping
	// and no loss).
	const escaped = escapeHtml(text);
	check(!/[<>"']/.test(escaped), "escapeHtml left a raw character", text, escaped);
	check(!/&(?!amp;|lt;|gt;|quot;|#39;)/.test(escaped), "escapeHtml left a bare &", text, escaped);
	check(unescapeHtml(escaped) === text, "escapeHtml is not reversible", text, escaped);

	// Normalizers: either the canonical value or the rejection value — never
	// anything else (this is what goes into the KV buckets).
	const country = normalizeCountry(text);
	check(country === "XX" || /^[A-Z]{2}$/.test(country), "normalizeCountry", text, country);

	const asn = normalizeAsn(text);
	check(
		asn === null || (Number.isInteger(asn) && asn >= 1 && asn <= 4_294_967_294),
		"normalizeAsn",
		text,
		asn,
	);
}
