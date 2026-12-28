import puppeteer from "npm:puppeteer-core@24.35.0";
import { END_YEAR, START_YEAR } from "../config.js";
import { readChartReleases, review } from "./review-isrc.js";
import { validateList } from "./merge-charts.js";

const charts = new URL("../data/charts/", import.meta.url);
const chrome = Deno.env.get("CHROME_EXECUTABLE_PATH") ??
	(Deno.build.os === "windows"
		? "C:/Program Files/Google/Chrome/Application/chrome.exe"
		: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome");

async function init() {
	const [year, rank] = Deno.args.map(Number);
	if (
		Deno.args.length > 2 ||
		(Deno.args.length && (!Number.isInteger(year) || year < START_YEAR || year > END_YEAR)) ||
		(Deno.args.length === 2 && (!Number.isInteger(rank) || rank < 1))
	) {
		throw new Error("Usage: deno task enrich [year [rank]]");
	}
	const entries = [];
	for (let y = START_YEAR; y <= (year ?? END_YEAR); y++) {
		const songs = JSON.parse(await Deno.readTextFile(new URL(`charts_${y}.json`, charts)));
		validateList(songs, y);
		entries.push(...songs.map((song) => ({ year: y, song })));
	}
	const todo = entries.filter((entry) =>
		year
			? entry.year === year && (!rank || rank === entry.song.rank)
			: !Object.hasOwn(entry.song, "isrc") || !entry.song.releaseYear
	);
	if (!todo.length) {
		if (rank) {
			throw new Error("Rank not found");
		}
		console.log("No new chart entries");
		return;
	}
	const file = await Deno.makeTempFile({ prefix: "chart-streak-", suffix: ".jsonl" });
	console.log(`Review report: ${file}`);
	const browser = await puppeteer.launch({ headless: true, executablePath: chrome });
	try {
		const page = await browser.newPage();
		for (const { year: chartYear, song } of todo) {
			const previous = entries.filter((entry) =>
				entry.year < chartYear &&
				(entry.song.detailUrl === song.detailUrl ||
					(entry.song.artist.toLowerCase() === song.artist.toLowerCase() &&
						entry.song.title.toLowerCase() === song.title.toLowerCase()))
			);
			let chart = { editions: [] };
			const errors = [];
			try {
				const response = await page.goto(song.detailUrl, {
					timeout: 60000,
					waitUntil: "domcontentloaded",
				});
				if (!response?.ok()) {
					throw new Error(`Chart page returned ${response?.status()}`);
				}
				chart = await page.evaluate(readChartReleases);
				if (!chart.year || !chart.artist || !chart.title) {
					errors.push("Incomplete chart page");
				}
			} catch (error) {
				errors.push(String(error));
			}
			const report = await review(song, chart, previous);
			report.errors.push(...errors);
			await Deno.writeTextFile(file, JSON.stringify({ chartYear, ...report }) + "\n", {
				append: true,
			});
			if (report.errors.length) {
				console.warn(chartYear, song.rank, report.errors);
				Deno.exitCode = 1;
			}
		}
	} finally {
		await browser.close();
	}
}

if (import.meta.main) {
	await init();
}
