/* --------------------------------------------------------------------------------------------------
Imports
---------------------------------------------------------------------------------------------------*/
import { initServiceWorker } from "./service-worker-registration.js";

async function fetchData(filePath) {
	try {
		const response = await fetch(filePath);
		if (!response.ok) {
			throw new Error(`Failed to fetch: ${response.status}`);
		}
		return await response.json();
	} catch (error) {
		console.error("Error loading charts data:", error);
		return {};
	}
}

/* --------------------------------------------------------------------------------------------------
Variables
---------------------------------------------------------------------------------------------------*/
const USE_SERVICE_WORKER = false; // enable or disable SW for this project
const SERVICE_WORKER_VERSION = "2026-03-12-v1"; // bump to force new SW and new cache
const AUTO_RELOAD_ON_SW_UPDATE = true; // reload page once after an update

let charts;
let randomChartEntries;
let currentSong;
let scrollTimeout;
let lastActiveSong;
const addLockDurationMs = 250;
const apiOrigin = location.origin === "http://127.0.0.1:5500"
	? "http://127.0.0.1:8787"
	: "https://chart-streak.tehes.workers.dev";
let isAddLocked = false;
let isSongLoading = false;
const highscoreKey = "chart-streak-highscore";
let highscore = 0;

const main = document.querySelector("main");
const player = document.querySelector("#deezer-player");
const strikeTemplate = document.querySelector("#strike-template");
const shuffleButton = document.querySelector("#shuffle .button");
let shuffleCounter;
const shuffleCounterElement = document.querySelector("#shuffle p");
let score;
const highscoreElement = document.querySelector("#score p");
let strikes;
const strikesElement = document.querySelectorAll("#strikes img");
const helpButton = document.querySelector("#help");
const helpDialog = document.querySelector("#helpDialog");
const helpBackdrop = document.querySelector("#helpBackdrop");

/* --------------------------------------------------------------------------------------------------
functions
---------------------------------------------------------------------------------------------------*/
function getRandomChartEntries(charts) {
	const randomEntries = [];
	// Select one random song from each bucket while keeping the real release year.
	Object.keys(charts).forEach((year) => {
		const entries = charts[year];
		if (entries.length > 0) {
			const randomIndex = Math.floor(Math.random() * entries.length);
			const randomEntry = entries[randomIndex];
			randomEntries.push({ ...randomEntry, year: randomEntry.releaseYear });
		}
	});

	// Shuffle the array using sort and Math.random
	randomEntries.sort(() => Math.random() - 0.5);

	return randomEntries;
}

async function getNextReadableSong() {
	while (randomChartEntries.length) {
		const song = randomChartEntries[0];
		const url = new URL(`${apiOrigin}/recording/${song.isrc}`);
		url.searchParams.set("artist", song.artist);
		url.searchParams.set("title", song.title);
		const alternatives = song.alternativeIsrcs ?? [];
		for (const code of alternatives) {
			url.searchParams.append("alternative", code);
		}
		const response = await fetch(url);
		if (!response.ok) {
			throw new Error(`Recording lookup failed: ${response.status}`);
		}
		const track = await response.json();
		if (track.unavailable === true) {
			randomChartEntries.shift();
			continue;
		}
		if (![song.isrc, ...alternatives].includes(track.isrc) ||
			!/^\d+$/.test(track.id) || !track.cover?.startsWith("https://")) {
			throw new Error("Invalid recording response");
		}
		randomChartEntries.shift();
		return { ...song, playbackId: track.id, cover: track.cover };
	}
	return null;
}

async function loadNextCurrentSong(start = false, shuffle = false) {
	isSongLoading = true;
	currentSong = null;
	// Keep the previous colors until the next cover is ready to fade in.
	player.replaceChildren();
	try {
		if (start) {
			const first = await getNextReadableSong();
			if (!first) {
				showGameOver(true);
				return false;
			}
			await insertSong(null, first);
		}
		currentSong = await getNextReadableSong();
		if (!currentSong) {
			showGameOver(true);
			return false;
		}
		embedDeezerTrack(currentSong);
		applyCoverColors(currentSong);
		if (shuffle) {
			shuffleCounter--;
			shuffleCounterElement.textContent = shuffleCounter;
		}
		shuffleButton.disabled = shuffleCounter === 0;
		for (const button of main.querySelectorAll(".add:disabled")) {
			button.disabled = false;
		}
		return true;
	} catch (error) {
		console.warn("Could not load recording", error);
		setCoverColors(null);
		const retry = document.createElement("button");
		retry.className = "button";
		retry.textContent = "Erneut versuchen";
		retry.addEventListener("click", () => loadNextCurrentSong(!main.querySelector(".song"), shuffle), { once: true });
		player.replaceChildren(retry);
		return false;
	} finally {
		isSongLoading = false;
	}
}

function embedDeezerTrack(randomSong) {
	const deezerID = randomSong.playbackId;
	const iframe = document.createElement("iframe");
	iframe.title = "deezer-widget";
	iframe.src = `https://widget.deezer.com/widget/auto/track/${deezerID}?tracklist=false`;
	iframe.frameBorder = "0";
	iframe.allowTransparency = "true";
	iframe.allow = "encrypted-media; clipboard-write"; // Add permissions for media playback and clipboard access

	player.appendChild(iframe);
}

async function applyCoverColors(song) {
	const image = new Image();
	image.crossOrigin = "anonymous";
	image.src = song.cover;
	try {
		const [{ getPalette }] = await Promise.all([
			import("./vendor/colorthief-3.3.0/index.browser.js"),
			image.decode(),
		]);
		if (currentSong !== song) {
			return;
		}
		const palette = await getPalette(image, { colorCount: 16, quality: 10 });
		if (currentSong === song) {
			setCoverColors(palette);
		}
	} catch (error) {
		console.warn("Could not read cover colors", error);
		if (currentSong === song) {
			setCoverColors(null);
		}
	}
}

function selectCoverTones(palette) {
	// Favor vivid colors with a visible share of the cover, ignoring isolated pixels.
	const colors = palette.filter((color) => color.proportion >= 0.005)
		.map((color) => {
			const { c, h } = color.oklch();
			return { c, h, score: c * Math.cbrt(color.proportion) };
		})
		.filter((color) => color.c >= 0.04)
		.sort((a, b) => b.score - a.score);

	if (!colors.length) {
		return { base: "0 0", accent: "0 0" };
	}

	for (const base of colors) {
		const accent = colors.find((color) => {
			const distance = Math.abs(base.h - color.h);
			const angle = Math.min(distance, 360 - distance);
			return angle >= 60 && angle <= 150;
		});
		if (accent) {
			return { base: `0.085 ${base.h}`, accent: `0.16 ${accent.h}` };
		}
	}

	// Keep the strongest cover hue and derive a companion only if no pair fits.
	const hue = colors[0].h;
	const shift = hue >= 120 && hue < 300 ? 75 : -75;
	return { base: `0.085 ${hue}`, accent: `0.16 ${(hue + shift + 360) % 360}` };
}

function setCoverColors(palette) {
	const root = document.documentElement;
	if (!palette?.length) {
		root.style.removeProperty("--cover-bg-tone");
		root.style.removeProperty("--cover-accent-tone");
		document.body.classList.remove("has-cover-bg-color");
		return;
	}
	const { base, accent } = selectCoverTones(palette);
	root.style.setProperty("--cover-bg-tone", base);
	root.style.setProperty("--cover-accent-tone", accent);
	document.body.classList.add("has-cover-bg-color");
}

async function insertSong(referenceElement = null, song = null) {
	const songToInsert = song || currentSong;

	if (!songToInsert) {
		console.warn("No song available to insert.");
		return;
	}

	// Clone the template and populate it with the song's data
	const template = document.querySelector("#timeline-template");
	const clone = template.content.cloneNode(true);
	const songElement = clone.querySelector(".song");
	const img = clone.querySelector("img");
	const titleElement = clone.querySelector(".title");
	const artistElement = clone.querySelector(".artist");
	const yearElement = clone.querySelector(".year");

	// Set the song's cover image, alt text, title, artist, and year
	img.src = songToInsert.cover;
	img.alt = `${songToInsert.artist} - ${songToInsert.title}`;
	titleElement.textContent = songToInsert.title;
	artistElement.textContent = songToInsert.artist;
	yearElement.textContent = songToInsert.year;
	songElement.setAttribute("data-year", songToInsert.year);
	// Attach event listeners to the plus buttons in the newly inserted song element
	const plusButtons = clone.querySelectorAll(".add");
	plusButtons.forEach((button) => button.addEventListener("click", clickButton));

	if (referenceElement) {
		// Replace the reference button with the newly created song element
		referenceElement.replaceWith(clone);
	} else {
		// If no reference element is provided, append the song to the main container
		main.appendChild(clone);
	}

	centerTimelineSong(songElement);
	songElement.addEventListener("click", centerSong, false);

	// If the current song was inserted, fetch a new random song and update the Deezer widget
	if (!song) {
		await loadNextCurrentSong();
	}
}

async function clickButton(event) {
	if (isAddLocked || isSongLoading || !currentSong) {
		return;
	}

	const button = event.currentTarget;
	const previousSong = button.previousElementSibling?.classList.contains("song")
		? button.previousElementSibling
		: null;
	const nextSong = button.nextElementSibling?.classList.contains("song")
		? button.nextElementSibling
		: null;

	// Check if there's a previous or next song that violates the correct chronological order.
	if (
		(previousSong && parseInt(previousSong.dataset.year) >= parseInt(currentSong.year)) ||
		(nextSong && parseInt(nextSong.dataset.year) <= parseInt(currentSong.year))
	) {
		applyStrike();
		if (event.detail === 0) {
			player.querySelector("button").focus();
		}
		return;
	}

	isAddLocked = true;
	setTimeout(() => {
		isAddLocked = false;
	}, addLockDurationMs);

	// Count the placement before loading the next song can end the game.
	score++;
	await insertSong(button);
}

async function clickShuffleButton() {
	if (isSongLoading || !currentSong) {
		return;
	}
	randomChartEntries.push(currentSong);
	await loadNextCurrentSong(false, true);
}

function handleScrollEvent() {
	clearTimeout(scrollTimeout); // Clear previous timer

	scrollTimeout = setTimeout(() => {
		const songs = document.querySelectorAll(".song");
		let closestSong = null;
		let minDistance = Infinity;

		const timelineCenter = main.offsetWidth / 2;
		const timelineLeft = main.scrollLeft;

		songs.forEach((song) => {
			const songLeft = song.offsetLeft - timelineLeft;
			const songCenter = songLeft + song.offsetWidth / 2;
			const distance = Math.abs(songCenter - timelineCenter);

			if (distance < minDistance) {
				minDistance = distance;
				closestSong = song;
			}
		});

		if (closestSong && closestSong !== lastActiveSong) {
			lastActiveSong = closestSong; // Update the last active song

			// Highlight the active song
			songs.forEach((song) => song.classList.remove("active"));
			closestSong.classList.add("active");
		}
	}, 150); // Set a delay of 150 ms
}

function applyStrike() {
	strikesElement[strikes].classList.add("active");
	strikesElement[strikes].src = "svg/cross.svg";
	strikes++;

	const strike = strikeTemplate.content.firstElementChild.cloneNode(true);
	strike.querySelector("img").src = currentSong.cover;
	strike.querySelector(".year").textContent = currentSong.year;
	player.replaceChildren(strike);
	shuffleButton.disabled = true;
	if (strikes < 3) {
		for (const button of main.querySelectorAll(".add")) {
			button.disabled = true;
		}
		randomChartEntries.push(currentSong);
		strike.querySelector("button").addEventListener("click", () => {
			loadNextCurrentSong();
		}, { once: true });
	} else {
		showGameOver();
		centerTimelineSong(
			lastActiveSong || document.querySelector(".song.active") ||
				document.querySelector(".song"),
		);
		globalThis.umami?.track("chartStreak", {
			highscore: score,
		});
	}
}

function syncHighscore(finalScore = null) {
	highscore = Math.max(highscore, finalScore ?? 0);
	try {
		const storedHighscore = localStorage.getItem(highscoreKey);
		const storedScore = Number(storedHighscore);
		if (Number.isSafeInteger(storedScore)) {
			highscore = Math.max(highscore, storedScore);
		}
		if (finalScore !== null && storedHighscore !== String(highscore)) {
			localStorage.setItem(highscoreKey, String(highscore));
		}
	} catch (error) {
		console.warn("Could not access the stored highscore:", error);
	}
	highscoreElement.textContent = highscore;
}

function showGameOver(noSongAvailable = false) {
	currentSong = null;
	shuffleButton.disabled = true;
	syncHighscore(score);

	const template = document.querySelector("#game-over-template");
	const clone = template.content.cloneNode(true);
	clone.querySelector(".score-summary").textContent = `Score: ${score} · Highscore: ${highscore}`;
	clone.querySelector(".no-songs").hidden = !noSongAvailable;
	clone.querySelector("#restart").addEventListener("click", resetGame, { once: true });
	if (noSongAvailable) {
		player.replaceChildren(clone);
	} else {
		player.querySelector(".strike button").replaceWith(clone);
	}

	const plusButtons = document.querySelectorAll(".add");
	plusButtons.forEach((button) => button.remove());
	main.classList.add("game-over");
}

function centerSong(ev) {
	centerTimelineSong(ev.currentTarget);
}

function centerTimelineSong(songElement) {
	if (!songElement) {
		return;
	}

	requestAnimationFrame(() => {
		songElement.scrollIntoView({
			behavior: "smooth",
			block: "center",
			inline: "center",
		});
	});
}

async function resetGame() {
	lastActiveSong = null;
	main.classList.remove("game-over");
	randomChartEntries = getRandomChartEntries(charts);
	currentSong = null;
	score = 0;
	syncHighscore();
	shuffleCounter = 3;
	shuffleCounterElement.textContent = shuffleCounter;
	strikes = 0;
	if (strikesElement[0].classList.contains("active")) {
		strikesElement.forEach((strike) => {
			strike.classList.remove("active");
			strike.src = "svg/cross-outline.svg";
		});
	}
	main.innerHTML = "";
	await loadNextCurrentSong(true);
	handleScrollEvent();
}

async function init() {
	initServiceWorker({
		useServiceWorker: USE_SERVICE_WORKER,
		serviceWorkerVersion: SERVICE_WORKER_VERSION,
		autoReloadOnSwUpdate: AUTO_RELOAD_ON_SW_UPDATE,
	});
	charts = await fetchData("data/merged-charts.json");

	document.addEventListener("touchstart", function () {}, false);
	main.addEventListener("scroll", handleScrollEvent, false);
	shuffleButton.addEventListener("click", clickShuffleButton, false);
	helpButton.addEventListener("click", () => {
		helpDialog.showModal();
	});
	helpBackdrop.addEventListener("click", () => {
		helpDialog.close();
	});

	resetGame();
}

/* --------------------------------------------------------------------------------------------------
public members, exposed with return statement
---------------------------------------------------------------------------------------------------*/
globalThis.app = {
	init,
	insertSong,
};

globalThis.app.init();
