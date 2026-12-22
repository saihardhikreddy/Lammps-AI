# Generated scripts: user guide

How to build, run, look at and export a liquid simulation in the **Generated script** mode of the
Runner tab: Lennard-Jones fluid, liquid argon, SPC/E water and molten Al, Cu, Ni and Fe. The
active-liquid mode has its own guide ([`active_liquid_user_guide.md`](active_liquid_user_guide.md)).
Run files, export formats and **Open dump** work the same in both modes.

## 1. Build a script

Open the **Runner** tab and make sure **Generated script** is selected. Open **Build a liquid
script**. Its fields:

| Field | Meaning |
|---|---|
| System | LJ fluid (reduced units), argon, SPC/E water, molten aluminium, copper, nickel or iron |
| Measure | Equilibrium liquid, self-diffusion (MSD), shear viscosity (Green-Kubo) or structure g(r) |
| Temperature | K; for the LJ fluid the reduced temperature T*. Empty: a liquid temperature for the system |
| Production ensemble | NVT, NPT, NVE or Langevin. Empty: NVT, or NVE for diffusion and viscosity |
| Number of atoms | Approximate; rounded to a whole lattice (32 – 200 000). For water, atoms = 3 × molecules |
| Box Lx, Ly, Lz and unit | The box; Å, nm or σ. Empty unit: σ for LJ and argon, Å for water and metals |
| Timestep | fs, or τ for the LJ fluid. Argon in fs is converted to τ |
| Dump / thermo interval | Steps between trajectory frames / thermo lines |

**Number of atoms and box size.** Each liquid model has a fixed density, so the number of atoms and
the box are not independent:

- Give **only a number of atoms**: the box is a cube holding the nearest whole lattice
  (e.g. 2000 LJ atoms → 8 × 8 × 8 fcc cells → 2048 atoms).
- Give **a box**: each side is rounded to whole lattice cells, and the number of atoms follows. The
  box may be non-cubic (e.g. 30 × 30 × 60 Å of copper → 8 × 8 × 17 cells, 4352 atoms). If you also
  gave a number of atoms, the summary says it was not used.
- Each side is between 2 and 40 lattice cells. A side shorter than twice the pair cutoff (5 σ for
  LJ, 19.6 Å for water) gets a warning.
- Molten metals start from a crystal of this size and expand when they melt (the melt runs at zero
  pressure), so the liquid box is larger than the starting one (aluminium: volume +16 %, measured).

As you edit, the summary shows the number of atoms, the actual box, lattice cells and every note on
what was used, converted or overridden. **Script preview** shows the script. The scripts are the
same validated templates the chatbot writes: the same values give the same script.

### Describe it in words

Type a description and click **Interpret**. Examples:

- `molten copper at 1500 K in a 30 x 30 x 60 A box, diffusion`
- `10,000 atoms of SPC/E water at 320 K in NPT`
- `Lennard-Jones fluid at T* = 1.2 in a 10 x 10 x 15 sigma box, dump every 200`
- `liquid argon at 90 K, 2k atoms, viscosity, timestep 5 fs`

It reads the system, what to measure (diffusion, MSD, viscosity, RDF, g(r)), temperatures in K or
`T* = …`, the ensemble, atom counts (`10,000`, `2k`, `N = 500`), boxes (`30 x 30 x 60 A`,
`box 12 sigma`, `box of side 3 nm`, `Lx = …, Ly = …, Lz = …`), the timestep (fs or ps) and dump or
thermo intervals. It shows what it understood, what it defaulted and what it did not use, then fills
the fields. It is a fixed set of rules, not a language model, and it never changes a model's density.
The chatbot understands the same box and atom-count phrases.

## 2. Run, watch, export

**Run in LAMMPS** starts the run with the engine chosen at the top (Auto, CPU or GPU). The terminal,
thermo charts and 3D viewer update live. When the run ends, **Run files** lists `in.run`, `log.lammps`,
`dump.lammpstrj` and any analysis output, with download links, a zip of the folder, and the
trajectory as `.xyz` or `.extxyz` (box, periodic boundaries, ids, types, per-atom kinetic energy).
**Open dump** in the viewer plays any LAMMPS text dump from your computer. Details of these are in
sections 6 and 7 of the [active-liquid guide](active_liquid_user_guide.md#6-download-and-export-the-results).
