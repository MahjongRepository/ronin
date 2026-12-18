package main

import (
	"context"
	"flag"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strings"
)

const (
	exitFailed = 1
	exitUsage  = 2
)

func main() {
	os.Exit(run(context.Background(), os.Args[1:], os.Stderr))
}

func run(ctx context.Context, args []string, stderr io.Writer) int {
	flags := flag.NewFlagSet("check-i18n", flag.ContinueOnError)
	flags.SetOutput(stderr)
	root := flags.String("root", "", "the repository root (default: the git top level)")
	if flags.Parse(args) != nil || flags.NArg() != 0 {
		return exitUsage
	}

	if *root == "" {
		topLevel, err := exec.CommandContext(ctx, "git", "rev-parse", "--show-toplevel").Output()
		if err != nil {
			_, _ = fmt.Fprintf(stderr, "check-i18n: find the repository root: %v\n", err)
			return exitUsage
		}

		*root = strings.TrimSpace(string(topLevel))
	}

	var problems []problem
	for _, a := range apps {
		problems = append(problems, checkApp(*root, a)...)
	}

	for _, p := range problems {
		_, err := fmt.Fprintln(stderr, p.format(*root))
		if err != nil {
			return exitFailed
		}
	}

	if len(problems) > 0 {
		return exitFailed
	}

	return 0
}
