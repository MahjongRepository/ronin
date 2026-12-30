package bots

import (
	"context"
	"slices"
)

type Defaults struct{}

func (Defaults) Levels() []Level { return []Level{Easy} }

func (Defaults) BinaryHash() string { return "" }

func (Defaults) Decide(_ context.Context, question Question) (int, error) {
	return slices.Index(question.Decision.Legal, question.Decision.Default), nil
}

func (Defaults) Release(string) {}
