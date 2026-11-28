package scraper

import (
	"testing"
)

func TestParseBaeToonCardsAndChapters(t *testing.T) {
	sampleHTML := `
	<a href="/title-detail/serena-68516247702284f83417ae87">
		<img src="https://cdn.example.net/covers/serena.webp" alt="Serena cover"/>
	</a>
	<a href="/chapter-detail/aaa111"><span>C. 152</span></a>
	<a href="/chapter-detail/bbb222"><span>C. 153</span></a>
	<script>\"id\":\"68de39cd1ec6dc083a2ff5d5\",\"title\":\"C. 73.1\",\"href\":\"/chapter-detail/68de39cd1ec6dc083a2ff5d5\"</script>
	`
	cards := parseBaeToonCards(sampleHTML)
	if len(cards) != 1 || cards[0].Title != "Serena" || cards[0].ID != "baetoon:serena-68516247702284f83417ae87" {
		t.Fatalf("unexpected cards: %+v", cards)
	}

	chapters := parseBaeToonChapters(sampleHTML)
	if len(chapters) != 3 || chapters[0].Number != "153" || chapters[2].Number != "73.1" {
		t.Fatalf("expected chapters sorted desc [153, 152, 73.1], got %+v", chapters)
	}
}

func TestParseBaeToonPagesDeduplicates(t *testing.T) {
	sample := `
	<img src="https://cdn.example.net/storage/abc/0/153/001.webp">
	<script>"https://cdn.example.net/storage/abc/0/153/001.webp\"","https://cdn.example.net/storage/abc/0/153/002.webp\""</script>
	`
	pages := parseBaeToonPages(sample)
	if len(pages) != 2 || pages[0] != "https://cdn.example.net/storage/abc/0/153/001.webp" || pages[1] != "https://cdn.example.net/storage/abc/0/153/002.webp" {
		t.Fatalf("unexpected pages: %+v", pages)
	}
}

func TestParseWebtoonClubRSCAndChapters(t *testing.T) {
	rsc := `\"href\":\"/webtoon/god-level-assassin-im-the-shadow\",\"children\":[\"img\",{\"src\":\"/uploads/covers/god-level-assassin_thumb.webp\",\"alt\":\"God-level Assassin\"}]`
	cards := parseWebtoonClubCards(rsc)
	if len(cards) != 1 || cards[0].Title != "God-level Assassin" || cards[0].CoverURL != "https://webtoonclub.com/uploads/covers/god-level-assassin_thumb.webp" {
		t.Fatalf("unexpected webtoonclub cards: %+v", cards)
	}

	chHTML := `<a href="/webtoon/god-level-assassin-im-the-shadow/chapter/10">Ch 10</a><a href="/webtoon/god-level-assassin-im-the-shadow/chapter/159">Ch 159</a>`
	chs := parseWebtoonClubChapters(chHTML, "god-level-assassin-im-the-shadow")
	if len(chs) != 2 || chs[0].Number != "159" || chs[1].Number != "10" {
		t.Fatalf("unexpected webtoonclub chapters: %+v", chs)
	}

	pagesRSC := `{\"filename\":\"chapters/1059269/13442432/002.webp\",\"sortOrder\":2},{\"filename\":\"chapters/1059269/13442432/001.webp\",\"sortOrder\":1}`
	pages := parseWebtoonClubPages(pagesRSC)
	if len(pages) != 2 || pages[0] != "https://webtoonclub.com/uploads/chapters/1059269/13442432/001.webp" || pages[1] != "https://webtoonclub.com/uploads/chapters/1059269/13442432/002.webp" {
		t.Fatalf("unexpected webtoonclub sorted pages: %+v", pages)
	}
}

func TestLooksLikeChallengeBody(t *testing.T) {
	if !looksLikeChallengeBody(`<html><head><title>Just a moment...</title></head><body><div class="cf-turnstile"></div></body></html>`) {
		t.Fatal("expected Cloudflare challenge HTML to be detected")
	}
	if looksLikeChallengeBody(`<html><head><title>Serena Chapter 153</title></head><body>Normal content</body></html>`) {
		t.Fatal("did not expect normal page to be flagged as challenge")
	}
}
