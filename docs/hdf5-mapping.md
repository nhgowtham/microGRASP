# Mapping files for lab HDF5 voxel maps

nf-HEDM, DCT and other lab voxel maps arrive as HDF5 files whose layout differs from lab to lab. Instead of a reader per lab, microGRASP reads them through a small **mapping file** (TOML) that names the datasets and the orientation convention. One mapping file serves every scan with the same layout.

```sh
micrograsp convert scan_042.h5 --mapping our_lab.mapping.toml
```

This writes `scan_042.bundle` next to the HDF5 file. In Python: `convert(source, bundle_dir, mapping_path=mapping_path)`.

## Example

`examples/hdf5/synthetic_lab_10x8x6.mapping.toml`, for `examples/hdf5/synthetic_lab_10x8x6.h5`:

```toml
grain_ids = "/scan/reconstruction/grain_id"
orientations = "/scan/grains/orientation"
orientation_convention = "quaternion_p+1"
phases = "/scan/grains/phase"
spacing_um = [0.5, 1.5, 2.0]
origin_um = [10.0, 0.0, -4.0]
laue_groups = { 1 = "m-3m", 2 = "6/mmm" }
```

## Keys

| Key | Required | Value |
|---|---|---|
| `grain_ids` | yes | Path of the voxel dataset of grain IDs: 3D integers, shape (Z, Y, X) with x varying fastest. 0 is matrix, void or unindexed, not a Grain; negative IDs are refused. |
| `orientations` | yes | Path of the per-Grain orientation dataset: shape (N, 4) for quaternions or (N, 3) for Euler angles. |
| `orientation_convention` | yes | How `orientations` is written; one of the values below. |
| `phases` | yes | Path of the per-Grain phase dataset: shape (N,) integers. |
| `spacing_um` | yes | Voxel size in µm, `[x, y, z]`. |
| `origin_um` | no | Outer corner of voxel (0, 0, 0) in µm, `[x, y, z]`; default `[0, 0, 0]`. |
| `laue_groups` | yes | Crystal symmetry of each phase as a Laue group symbol: `-1`, `2/m`, `mmm`, `4/m`, `4/mmm`, `-3`, `-3m`, `6/m`, `6/mmm`, `m-3`, `m-3m`. Every phase that a Grain uses must be listed. |

Dataset paths are HDF5 paths inside the file, with or without the leading `/`.

**Per-Grain rows start at grain ID 1**: row k of `orientations` and `phases` describes grain ID k + 1. There is no row for ID 0. Extra rows (Grains with no voxels) are ignored; a grain ID with no row is refused. A layout with a dummy row for ID 0 (as DREAM3D uses) does not fit and would shift every orientation by one Grain.

## Orientation conventions

All conventions are passive (sample to crystal). Quaternions are scalar first; they are normalised on reading and either sign may be used.

| Value | Row | Example of software using it |
|---|---|---|
| `quaternion_p-1` | (q0, q1, q2, q3) with P = −1 | DAMASK |
| `quaternion_p+1` | (q0, q1, q2, q3) with P = +1 | orix |
| `bunge_euler_rad` | Bunge (phi1, Phi, phi2), ZXZ, radians | |
| `bunge_euler_deg` | Bunge (phi1, Phi, phi2), ZXZ, degrees | |

P = +1 and P = −1 quaternions of the same rotation have opposite vector parts (Rowenhorst et al. 2015, doi:10.1088/0965-0393/23/8/083501). Check your lab software's documentation; if unsure, convert one Grain of known orientation and compare its IPF colour with your lab software. The reader converts every convention to the one the GrainMap stores (ADR 0002).

## Errors

The converter refuses, naming the mapping file and the HDF5 file, when:

- a required key is missing, or `orientation_convention` is not one of the values above;
- a dataset the mapping names is not in the HDF5 file (the message names the key and the path);
- a dataset has the wrong shape, such as (N, 3) orientations for a quaternion convention;
- a grain ID is negative, or has no row in `orientations` or `phases`;
- a phase used by a Grain has no known Laue group in `laue_groups`.
