package wire

import "github.com/MahjongRepository/ronin/backend/game/internal/engine/play"

type variableRule struct {
	key       string
	variation play.Variations
	standard  Value
	varied    Value
}

var variableRules = [...]variableRule{
	{key: "starting_score", variation: play.VariationNoOka, standard: Int(25000), varied: Int(30000)},
	{key: "uma", variation: play.VariationWideUma, standard: Str("20/10"), varied: Str("30/10")},
	{key: "tobi", variation: play.VariationNoTobi, standard: Bool(true), varied: Bool(false)},
	{key: "agariyame", variation: play.VariationNoAgariyame, standard: Bool(true), varied: Bool(false)},
	{key: "extra_round", variation: play.VariationNoExtension, standard: Bool(true), varied: Bool(false)},
	{key: "split_ties", variation: play.VariationSplitTies, standard: Bool(false), varied: Bool(true)},
	{key: "double_yakuman", variation: play.VariationSingleYakuman, standard: Bool(true), varied: Bool(false)},
	{key: "triple_ron_draw", variation: play.VariationTripleRonAborts, standard: Bool(false), varied: Bool(true)},
}

// VariationOf returns what the rule named key varies when set to value, nothing for Ronin's own
// value; false for an unknown rule or a value it does not take.
func VariationOf(key string, value Value) (play.Variations, bool) {
	for _, rule := range variableRules {
		switch {
		case rule.key != key:
		case value == rule.standard:
			return 0, true
		case value == rule.varied:
			return rule.variation, true
		}
	}

	return 0, false
}

func overridesOf(variations play.Variations) StrMap {
	overrides := StrMap{}
	for _, rule := range variableRules {
		if variations.Has(rule.variation) {
			overrides = append(overrides, StrField{Key: rule.key, Value: rule.varied})
		}
	}

	return overrides
}

// RuleChanges lists what ruleset's variations change as pairs of a rule's name and its value, for a
// live message, whose maps are keyed by Key alone; false where nothing is varied.
func RuleChanges(ruleset play.Ruleset) (Array, bool) {
	overrides := overridesOf(ruleset.Variations())
	changes := make(Array, 0, len(overrides))
	for _, f := range overrides {
		changes = append(changes, Array{Str(f.Key), f.Value})
	}

	return changes, len(changes) > 0
}

func variationsOf(overrides StrMap) (play.Variations, bool) {
	var variations play.Variations
	for _, f := range overrides {
		variation, known := VariationOf(f.Key, f.Value)
		if !known || variation == 0 || variations.Has(variation) {
			return 0, false
		}

		variations |= variation
	}

	return variations, true
}
