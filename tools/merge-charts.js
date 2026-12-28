import { END_YEAR, START_YEAR } from "../config.js";

const root = new URL("../", import.meta.url);
const charts = new URL("data/charts/", root);
const output = new URL("data/merged-charts.json", root);
const isrcPattern = /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/;
const fields = new Set([
	"rank",
	"artist",
	"title",
	"detailUrl",
	"releaseYear",
	"isrc",
	"alternativeIsrcs",
]);

export function validateList(songs, year) {
	const count = year < 1980 ? 50 : year < 1989 ? 75 : 100;
	if (!Array.isArray(songs) || songs.length !== count) {
		throw new Error(`${year}: expected ${count} entries`);
	}
	const urls = new Set();
	for (const [index, song] of songs.entries()) {
		if (
			song.rank !== index + 1 || urls.has(song.detailUrl) ||
			!/^https:\/\/www\.offiziellecharts\.de\/charts\/titel-details-\d+$/.test(
				song.detailUrl,
			) ||
			![song.artist, song.title].every((v) =>
				typeof v === "string" && v.trim() && v.length <= 300
			)
		) {
			throw new Error(`${year} #${index + 1}: invalid chart entry`);
		}
		urls.add(song.detailUrl);
	}
}

function git(...args) {
	const result = new Deno.Command("git", { args, cwd: root, stdout: "piped" }).outputSync();
	if (!result.success) {
		throw new Error("Cannot verify existing assignments against Git HEAD");
	}
	return new TextDecoder().decode(result.stdout);
}

export function changedAssignments(previous, songs) {
	return previous.flatMap((before, index) => {
		if (!before.isrc) {
			return [];
		}
		const after = songs[index];
		const assignments = (row) => [row.isrc, ...(row.alternativeIsrcs ?? [])].join(", ");
		if (
			after && before.detailUrl === after.detailUrl &&
			assignments(before) === assignments(after)
		) {
			return [];
		}
		return [
			`#${before.rank} ${before.artist} – ${before.title}: ${assignments(before)} -> ${
				after ? assignments(after) : "removed"
			}`,
		];
	});
}

export function mergeSongs(songs) {
	const byUrl = new Map();
	const byCode = new Map();
	const byName = new Map();
	const merged = {};
	for (const { year, song } of songs) {
		const { artist, title, detailUrl, releaseYear, isrc, alternativeIsrcs } = song;
		const label = `${year} #${song.rank} ${artist} – ${title}`;
		if (
			Object.keys(song).some((key) => !fields.has(key)) ||
			!Number.isInteger(releaseYear) || releaseYear < 1900 || releaseYear > year
		) {
			throw new Error(`${label}: unexpected fields or invalid release year`);
		}
		if (
			alternativeIsrcs !== undefined && (!isrc || !Array.isArray(alternativeIsrcs) ||
				!alternativeIsrcs.length || alternativeIsrcs.length > 4)
		) {
			throw new Error(`${label}: invalid alternatives`);
		}
		const codes = isrc === null ? [] : [isrc, ...(alternativeIsrcs ?? [])];
		if (
			new Set(codes).size !== codes.length ||
			codes.some((code) => typeof code !== "string" || !isrcPattern.test(code))
		) {
			throw new Error(`${label}: missing, invalid or repeated ISRC`);
		}
		const entry = { artist, title, releaseYear, isrc, alternativeIsrcs };
		const name = JSON.stringify([artist, title]).toLowerCase();
		if (byName.has(name) && byName.get(name) !== detailUrl) {
			throw new Error(`${label}: conflicting detail URLs for the same artist and title`);
		}
		byName.set(name, detailUrl);
		if (byUrl.has(detailUrl)) {
			if (byUrl.get(detailUrl) !== JSON.stringify(entry)) {
				throw new Error(`${label}: conflicting assignments across chart years`);
			}
			continue;
		}
		byUrl.set(detailUrl, JSON.stringify(entry));
		for (const code of codes) {
			if (byCode.has(code)) {
				throw new Error(`${label}: ${code} also appears on ${byCode.get(code)}`);
			}
			byCode.set(code, label);
		}
		if (isrc) {
			(merged[Math.max(START_YEAR, releaseYear)] ??= []).push(entry);
		}
	}
	return merged;
}

async function init() {
	if (Deno.args.some((arg) => !["--check", "--accept-changes"].includes(arg))) {
		throw new Error("Expected --check or --accept-changes");
	}
	const files = new Set(
		git("ls-tree", "-r", "--name-only", "HEAD", "data/charts").trim().split("\n"),
	);
	const entries = [];
	const changes = [];
	for await (const file of Deno.readDir(charts)) {
		if (file.name.endsWith(".json") && !/^charts_\d{4}\.json$/.test(file.name)) {
			throw new Error(`Unexpected chart file: ${file.name}`);
		}
		if (file.name.endsWith(".json")) {
			const year = Number(file.name.slice(7, 11));
			if (year < START_YEAR || year > END_YEAR) {
				throw new Error(`${file.name} outside configured years`);
			}
		}
	}
	for (let year = START_YEAR; year <= END_YEAR; year++) {
		const file = `data/charts/charts_${year}.json`;
		const songs = JSON.parse(await Deno.readTextFile(new URL(file, root)));
		validateList(songs, year);
		entries.push(...songs.map((song) => ({ year, song })));
		if (files.delete(file)) {
			const previous = JSON.parse(git("show", "HEAD:" + file));
			changes.push(...changedAssignments(previous, songs).map((text) => year + " " + text));
		}
	}
	if ([...files].some((file) => file.endsWith(".json"))) {
		throw new Error("Previously tracked chart files missing from configured years");
	}
	const merged = mergeSongs(entries);
	if (changes.length) {
		console.warn(changes.join("\n"));
		if (!Deno.args.includes("--accept-changes")) {
			throw new Error("Review assignment changes before using --accept-changes");
		}
	}
	const count = Object.values(merged).flat().length;
	console.log(
		`${entries.length} placements, ${
			entries.filter(({ song }) => !song.isrc).length
		} unresolved, ${count} recordings in ${Object.keys(merged).length} buckets`,
	);
	if (!Deno.args.includes("--check")) {
		await Deno.writeTextFile(output, JSON.stringify(merged));
	}
}

if (import.meta.main) {
	await init();
}
