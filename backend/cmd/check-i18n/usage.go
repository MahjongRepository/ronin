package main

import (
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"
)

const keyPattern = `[a-z][a-z0-9_]*(?:\.[a-z0-9_]+)+`

var (
	lookupCall = regexp.MustCompile(`\b(?:t|tParts|translate|translate_markup)\(` +
		`\s*(?:[A-Za-z_][\w.]*\s*,\s*)?` +
		`(?:"([^"'` + "`" + `$]*?)"|'([^"'` + "`" + `$]*?)'|` + "`" + `([^"'` + "`" + `$]*?)` + "`" + `)`)
	stringLiteral = regexp.MustCompile(`"(` + keyPattern + `)"|'(` + keyPattern + `)'|` +
		"`(" + keyPattern + ")`")
	quotedLiteral = regexp.MustCompile(`"(` + keyPattern + `)"|'(` + keyPattern + `)'`)
)

var (
	fileNameSuffixes = []string{".html", ".json", ".js", ".ts", ".py", ".go"}
	skippedDirs      = []string{
		"node_modules", "dist", "coverage", "tests", "__tests__", "__pycache__", ".venv", "testdata",
	}
)

func capturedStrings(re *regexp.Regexp, text string) []string {
	var captured []string
	for _, match := range re.FindAllStringSubmatchIndex(text, -1) {
		for group := 1; group < len(match)/2; group++ {
			if start := match[2*group]; start >= 0 {
				captured = append(captured, text[start:match[2*group+1]])
				break
			}
		}
	}

	return captured
}

func listSources(root string, a app) ([]string, error) {
	var files []string
	excluded := func(path string) bool {
		return slices.ContainsFunc(a.excludedDirs, func(dir string) bool { return path == filepath.Join(root, dir) })
	}
	for _, sourceRoot := range a.sourceRoots {
		err := filepath.WalkDir(filepath.Join(root, sourceRoot), func(path string, entry fs.DirEntry, err error) error {
			switch {
			case err != nil:
				return err
			case entry.IsDir() && (slices.Contains(skippedDirs, entry.Name()) || excluded(path)):
				return filepath.SkipDir
			case entry.IsDir(), strings.HasSuffix(entry.Name(), "_test.go"):
				return nil
			case slices.Contains(a.sourceSuffixes, filepath.Ext(path)):
				files = append(files, path)
			}

			return nil
		})
		if err != nil {
			return nil, err
		}
	}

	return files, nil
}

func checkLookedUp(source string, lookedUp []string, en *catalog) []problem {
	var problems []problem
	unique := slices.Clone(lookedUp)
	slices.Sort(unique)
	for _, key := range slices.Compact(unique) {
		if !keyShape.MatchString(key) {
			problems = append(problems, problem{source, key, "looked up in code but not dotted lower-case words"})
			continue
		}

		if _, ok := en.values[key]; !ok {
			problems = append(problems, problem{
				source, key,
				"looked up in code but absent from " + filepath.Base(en.path),
			})
		}
	}

	return problems
}

func hasAnyPrefix(key string, prefixes []string) bool {
	return slices.ContainsFunc(prefixes, func(prefix string) bool { return strings.HasPrefix(key, prefix) })
}

func hasAnySuffix(key string, suffixes []string) bool {
	return slices.ContainsFunc(suffixes, func(suffix string) bool { return strings.HasSuffix(key, suffix) })
}

func namespaceOf(key string) string {
	namespace, _, _ := strings.Cut(key, ".")
	return namespace
}

func checkUsage(root string, a app, en *catalog) []problem {
	sources, err := listSources(root, a)
	if err != nil {
		return []problem{{en.path, "-", "cannot list the sources: " + err.Error()}}
	}

	namespaces := map[string]bool{}
	for key := range en.values {
		namespaces[namespaceOf(key)] = true
	}

	var problems []problem
	used := map[string]bool{}
	for _, source := range sources {
		data, readErr := os.ReadFile(source)
		if readErr != nil {
			problems = append(problems, problem{source, "-", "cannot read: " + readErr.Error()})
			continue
		}

		if !utf8.Valid(data) {
			problems = append(problems, problem{source, "-", "not valid UTF-8"})
			continue
		}

		text := string(data)
		lookedUp := capturedStrings(lookupCall, text)
		if a.literalsInNamespacesAreKeys {
			for _, literal := range capturedStrings(quotedLiteral, text) {
				if namespaces[namespaceOf(literal)] && !hasAnySuffix(literal, fileNameSuffixes) {
					lookedUp = append(lookedUp, literal)
				}
			}
		}

		problems = append(problems, checkLookedUp(source, lookedUp, en)...)
		for _, key := range lookedUp {
			if keyShape.MatchString(key) {
				used[key] = true
			}
		}

		for _, literal := range capturedStrings(stringLiteral, text) {
			used[literal] = true
		}
	}

	for _, key := range slices.Sorted(maps.Keys(en.values)) {
		if !used[key] && !hasAnyPrefix(key, a.dynamicPrefixes) {
			problems = append(problems, problem{en.path, key, "used nowhere in code and not under a dynamic prefix"})
		}
	}

	return problems
}
