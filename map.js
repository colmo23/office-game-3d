// Level data traced from floor-plan.png. All coordinates are in image pixels (1524 x 734).
// Rects are [x, y, w, h]. Press G in-game to overlay these on the plan for tuning.
const MAP = {
  width: 1524,
  height: 734,

  // Interior floor area (drawn as carpet under the plan).
  floor: [55, 96, 1425, 515],

  // Block movement AND bullets.
  walls: [
    // Outer shell
    [55, 96, 1425, 9],     // top
    [55, 96, 9, 515],      // left
    [1471, 96, 9, 515],    // right (fire exit side)
    [55, 602, 250, 9],     // bottom, left of core
    [750, 602, 730, 9],    // bottom, right of core

    // Core: Stair No 1, lift lobby, WCs (solid block)
    [300, 388, 455, 300],

    // Top rooms (R.02 meeting, R.03 office 1, R.04 office 2): bottom wall with doors D04, D05, D06
    [55, 241, 160, 8],
    [250, 241, 12, 8],
    [297, 241, 218, 8],
    [550, 241, 12, 8],
    // Room dividers
    [251, 96, 8, 153],
    [406, 96, 8, 153],
    [554, 96, 8, 153],

    // Comms room / store room: right wall with door D03, divider with a gap
    [186, 249, 8, 113],
    [186, 397, 8, 16],
    [64, 352, 46, 8],
    [150, 352, 36, 8],

    // R.01 board room: top wall with door D02, right wall against the core
    [64, 405, 176, 8],
    [290, 405, 10, 200],

    // R.07 kitchen: top wall with door D08, right wall
    [755, 386, 170, 8],
    [962, 386, 42, 8],
    [996, 386, 8, 218],
  ],

  // Block movement but NOT bullets (you can shoot over desks).
  desks: [
    // Open-plan workstations, top row of clusters
    [645, 135, 67, 165],
    [785, 135, 65, 165],
    [905, 135, 65, 165],
    [1040, 135, 65, 165],
    [1195, 135, 65, 165],
    [1330, 135, 65, 165],
    // Open-plan workstations, bottom row of clusters
    [1040, 420, 65, 165],
    [1195, 420, 65, 165],
    [1330, 420, 65, 165],
    // Kitchen: two long tables running east-west
    [821, 460, 120, 30],
    [821, 530, 120, 30],
    // Meeting room table, board room table
    [100, 162, 100, 30],
    [125, 484, 105, 50],
    // Office desks
    [338, 172, 55, 32],
    [420, 172, 60, 32],
  ],

  // Kitchen units in an L on your right as you enter through D08: the west wall (against
  // the core) and the north wall up to the door. Block movement but not bullets, like desks.
  units: [
    [755, 394, 12, 208],   // west wall
    [767, 394, 118, 12],   // north wall: counter + tall oven unit, then the coffee table before door D08
  ],

  // Furniture that blocks movement (and low bullets). [x, y, w, h, kind]
  props: [
    [569, 109, 12, 12, 'plant'],
    [742, 109, 12, 12, 'plant'],
    [1453, 112, 12, 12, 'plant'],
    [1009, 584, 12, 12, 'plant'],
    [1009, 398, 11, 11, 'cooler'],
    [588, 373, 32, 14, 'printer'],   // behind the ammo pickup
    [628, 373, 34, 14, 'cabinet'],
    [1452, 190, 17, 44, 'cabinet'],
    [420, 358, 70, 30, 'pod'],       // two phone pods against the core, between stairs and lifts
    [887, 395, 31, 11, 'coffeebar'], // kitchen: side table with two bean-to-cup machines, right of D08 as you enter
  ],

  // Enemy spawn points: stairs, lift lobby, fire exit D07, far corner of open plan.
  spawns: [
    { x: 390, y: 368, name: 'Stair No 1' },
    { x: 520, y: 368, name: 'Lift lobby' },
    { x: 1450, y: 355, name: 'Fire exit' },
    { x: 1440, y: 575, name: 'Open plan' },
  ],

  // Pickups respawn here on a timer.
  pickups: [
    { x: 900, y: 420, type: 'coffee' },  // kitchen
    { x: 605, y: 355, type: 'ammo' },    // printer location
    { x: 125, y: 300, type: 'ammo' },    // comms room
    { x: 175, y: 565, type: 'coffee' },  // board room
  ],

  playerStart: { x: 870, y: 345 },
};
