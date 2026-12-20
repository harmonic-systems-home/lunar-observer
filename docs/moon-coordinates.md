# Moon coordinates: the contract

Format 1, approved by Rick 2026-12-19.

How a picture says where the Moon lies in it, so that any pixel can be turned into a lunar latitude and
longitude, and back. Celestron-Workbench writes it; lunar-observer reads it, for the grid, the finder and the
measuring tools. The same record travels two ways:

- **JSON**, the master copy, beside the picture.
- **XMP**, inside the JPEG, so a copied picture keeps its coordinates.

The machine-readable rules are in [moon-coordinates.schema.json](moon-coordinates.schema.json). A change to
this contract is made here first, then in both repos.

## Where the JSON is

| Picture | File | Key |
|---|---|---|
| A Moon Mosaic run | `<run>/processing/finish.json` | `selenographic` |
| DWARF images | `Composite/selenographic.json` | `images.<journal key>`, or `images.file:<file name>` |
| On the website | `site/data/journal.json` | `geo` on each asset. Records made before this contract lack `format`, `width`, `height` and `method` |

A picture that can't be placed reliably has no record. Readers show it without coordinates.

The terminator composites are outside this contract. They are drawn at a chosen libration, seen from infinitely far
away, and the exporter makes their `geo` itself. Their disc fields mean the same as here.

## Fields

Pixels are those of the full-size picture the record belongs to. x runs right and y runs down from the top left
corner. Angles are in degrees. Latitudes are north positive and longitudes east positive (Mare Crisium's side),
from -180 to 180, in the mean-Earth/polar-axis frame that lunar maps use. Readers ignore fields they don't know, so
a new one doesn't need a new format number.

| Field | Needed | In the XMP | Meaning |
|---|---|---|---|
| `format` | yes | yes | `1`. Records made before this contract have none, and are read the same way |
| `width`, `height` | yes | yes | The size of the picture the pixels refer to |
| `cx`, `cy` | yes | yes | The disc's centre |
| `r` | yes | yes | The disc's radius: the limb of a sphere 1737.4 km in radius |
| `north_deg` | yes | yes | Lunar north's direction, counterclockwise from the picture's up |
| `mirrored` | yes | yes | East and west swapped, as through a star diagonal |
| `sub_earth_lat`, `sub_earth_lon` | yes | yes | The libration: the point at the disc's centre |
| `distance_radii` | yes | yes | From the observer to the Moon's centre, in Moon radii. Without it (composites, older records) the view is orthographic |
| `sub_solar_lat`, `sub_solar_lon` | yes | yes | Where the Sun was overhead |
| `utc` | yes | yes | The middle of the capture, `YYYY-MM-DDTHH:MM:SSZ` |
| `method` | yes | yes | How it was placed: see below |
| `note` | no | yes | A limit on where the record holds, in words |
| `zenith_up_north_deg` | no | yes | Where lunar north would point with the zenith up |
| `observer_lat`, `observer_lon` | published only | published only | The published observing coordinates, on the Earth: what the four values above that depend on the place were calculated for, at sea level. See Observing location |
| `placed` | no | no | The fit's details: craters used, pixels left over, standard errors |
| `source` | no | no | The same in words |

`method` is one of these, with `+map` added when a map of the Moon's measured heights then refined it:

| Value | Placed by | Typical error, at a radius of 1600 px |
|---|---|---|
| `craters` | the rims of known craters, each fitted by itself | 2 px, 0.03° |
| `craters-together` | a few craters' rims taken together, at the limb's size | 4 to 9 px, 0.1° |
| `matched` | matching to another picture that was placed | 2 px on mosaics; more on small pictures |
| `limb` | the limb and the bright limb's direction alone | 5 px, 1° to 4° |

## The geometry

With latitude `b`, longitude `l`, the sub-Earth point `b0`, `l0`, and the distance `D`:

```
x = cos b · sin(l − l0)
y = sin b · cos b0 − cos b · cos(l − l0) · sin b0
z = sin b · sin b0 + cos b · cos(l − l0) · cos b0       in view when z > 1/D
k = r · sqrt(D² − 1) / (D − z)                          r alone, without D
x = −x if mirrored;  a = north_deg
px = cx + k · (x · cos a − y · sin a)
py = cy − k · (x · sin a + y · cos a)
```

`project()` and `unproject()` in `site/viewer.js` are the reference implementation.

## The XMP

- Namespace: `https://harmonic-systems-home.github.io/lunar-observer/ns/moon/1/`, prefix `moon`. It is a name,
  not a page. A format that old readers would misread gets a new number in both the namespace and `format`.
- The properties have the same names as the JSON fields, and only those marked "In the XMP" are written.
- They are simple text properties of one `rdf:Description`. Others may stand beside it in the packet, such as the
  [capture details](capture-details.md); go by the namespace. Numbers are decimal with a point; `mirrored` is
  `True` or `False`.

```xml
<rdf:Description rdf:about=""
   xmlns:moon="https://harmonic-systems-home.github.io/lunar-observer/ns/moon/1/"
   moon:format="1" moon:width="3324" moon:height="2569"
   moon:cx="1640.0" moon:cy="883.0" moon:r="1644.0" moon:north_deg="-74.2"
   moon:sub_earth_lat="-5.5" moon:sub_earth_lon="-8.5" moon:distance_radii="215.2"
   moon:sub_solar_lat="-1.3" moon:sub_solar_lon="57.1"
   moon:utc="2026-12-19T07:27:33Z" moon:method="craters" moon:mirrored="False"/>
```

### Rules for anyone handling the pictures

- **Reading:** if the picture isn't `width` × `height`, scale `cx`, `cy` and `r` when both sides changed by the
  same factor. Otherwise it was cropped: ignore the record. A turn by 180° or a mirroring by another program
  can't be noticed.
- **Resizing:** write the record again for the new size.
- **Where both exist, the JSON wins.**
- **Writing:** the XMP is put in without touching the pixels, and only when it changed, because the importer
  knows a file by its hash.
- **Published copies:** `export.make_public_image` removes all XMP. `export.ensure_coordinates` then writes the
  published record back, for the published size, if the record is complete (has `format`, `width`, `height` and
  `method`).

## Observing location

To protect residential privacy, published observing coordinates incorporate a fixed geographic offset of less than 1 km.
All observations from the same site use the same offset.

Images and capture times are not altered. Libration, distance and zenith direction are calculated for the published
coordinates; the offset changes them by about 0.0001°, 0.001 lunar radii and 0.01°. The precise location correction may be
made available for scientific research requiring greater geographic precision.

## Privacy

Libration, distance and the zenith's direction depend on where the picture was taken.

- **Private records** (`finish.json`, `Composite/selenographic.json` and the XMP in the JPEGs beside them) are calculated from
  the real site. Those JPEGs are private too.
- **Published records** are recalculated by lunar-observer's export from `utc`: at a home, from a fixed private
  reference point less than 1 km away; at a public place, from the place itself. That covers `sub_earth_lat`, `sub_earth_lon` (4 decimals),
  `distance_radii` (3) and `zenith_up_north_deg` (2). The XMP of a published picture comes from the published record.
  Using a reference point changes the libration by about 0.0001°, the distance by under 0.001 radii and the zenith's
  direction by about 0.01°, all less than the placement's own error.
- `placed` may be published: it says how well the craters fitted, and nothing about the zenith. `source` is not.
- A published record gives the reference point as `observer_lat` and `observer_lon`. No record, private or published, holds a
  private site's real coordinates, an altitude, a file path or a serial number.
