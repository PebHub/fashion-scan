// The fixed choices for describing clothes. The ids are stored, so they must never change.

export const TYPES = [
  ['top', 'Top'],
  ['shirt', 'Shirt'],
  ['knitwear', 'Knitwear'],
  ['jacket', 'Jacket'],
  ['trousers', 'Trousers'],
  ['skirt', 'Skirt'],
  ['dress', 'Dress'],
  ['shoes', 'Shoes'],
  ['bag', 'Bag'],
  ['accessory', 'Accessory'],
  ['other', 'Other'],
].map(([id, label]) => ({ id, label }));

export const COLORS = [
  ['black', 'Black', '#1b1b1d'],
  ['grey', 'Grey', '#8b8e93'],
  ['white', 'White', '#fafafa'],
  ['beige', 'Beige', '#d8c4a0'],
  ['brown', 'Brown', '#7a4e2d'],
  ['red', 'Red', '#c8262c'],
  ['orange', 'Orange', '#ee7d22'],
  ['yellow', 'Yellow', '#f2c929'],
  ['green', 'Green', '#3c8a47'],
  ['blue', 'Blue', '#2f6fc4'],
  ['navy', 'Navy', '#1d2a4d'],
  ['purple', 'Purple', '#74459b'],
  ['pink', 'Pink', '#ec8fb2'],
].map(([id, label, hex]) => ({ id, label, hex }));

export const SEASONS = [
  ['spring', 'Spring'],
  ['summer', 'Summer'],
  ['autumn', 'Autumn'],
  ['winter', 'Winter'],
].map(([id, label]) => ({ id, label }));

export const labelOf = (choices, id) => choices.find((c) => c.id === id)?.label ?? id;
