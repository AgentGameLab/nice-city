import assert from 'node:assert/strict';
import { test } from 'node:test';
import { recipes, recipeById } from '../../src/kit/pbr/registry.js';
import { materials } from '../../src/wish/lexicon.js';

test('registry has all 20 stable IDs and distinct aliases',()=>{
  assert.deepEqual(recipes.map(recipe=>recipe.id),'marble obsidianGold patinaBronze basaltMoss terracotta mithrilRune terrazzo tile limewall paint varnishwood enamel fabric metal redwood wetCobble whiteMarble gildedRelief navyVelvet walnutCarved'.split(' '));
  assert.equal(materials.size,40);
  for(const recipe of recipes){
    assert.equal(recipeById(recipe.id),recipe);
    assert.equal(materials.get(recipe.label),recipe.id);
    assert.doesNotMatch(recipe.id,/(src|texture|model)$/i);
  }
  assert.equal(recipeById('constructor'),undefined);
});
