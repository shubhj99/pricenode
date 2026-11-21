import test from 'node:test';
import assert from 'node:assert/strict';
import {targetPrice} from './target-price.mjs';
const scenario={basePaise:10000,baselinePerHour:10,seasonality:1,elasticity:-1,targetUnits:20,horizonHours:1,minPaise:1000,maxPaise:12000};
test('finds highest paise price meeting demand target',()=>{const r=targetPrice(scenario);assert.equal(r.pricePaise,5000);assert.equal(r.expectedUnits,20);});
test('reports unreachable targets and ceiling-limited scenarios',()=>{assert.equal(targetPrice({...scenario,targetUnits:101}).status,'unreachable_below_floor');assert.equal(targetPrice({...scenario,targetUnits:1}).status,'target_exceeded_at_ceiling');});
test('validates demand and price inputs',()=>{assert.throws(()=>targetPrice({...scenario,elasticity:0}));assert.throws(()=>targetPrice({...scenario,minPaise:1.5}));assert.throws(()=>targetPrice({...scenario,baselinePerHour:0}));});
