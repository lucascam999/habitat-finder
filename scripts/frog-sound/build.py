#!/usr/bin/env python3
"""Cut the BirdNET Live sound model down to Australian frogs.

Usage: python3 -I scripts/frog-sound/build.py <unzipped BNL folder>
Needs: pip install onnx numpy

Source: BirdNET+ V3.0.1, BirdNET+_V3.0_Global_10K_BNL.zip,
https://doi.org/10.5281/zenodo.24362980 (Apache License 2.0). Only the last
layer changes: rows for classes that are not Australian frogs are dropped, so
the frogs that stay score exactly as in the full model.
"""
import csv, json, sys
from pathlib import Path
import numpy as np
import onnx
from onnx import numpy_helper

# Native frog genera, in the names the model uses, plus the Cane Toad.
GENERA = set('''Adelotus Assa Austrochaperina Chlorohyla Colleeneremia Cophixalus Crinia Cyclorana Drymomantis
Dryopsophus Geocrinia Heleioporus Lechriodus Limnodynastes Litoria Mixophyes Neobatrachus Notaden Papurana Paracrinia
Pelodryas Pengilleyia Philoria Platyplectrum Pseudophryne Ranoidea Rawlinsonia Rhyaconastes Sylvagemma
Taudactylus Uperoleia'''.split())
OUT = Path(__file__).resolve().parents[2] / 'vendor' / 'frog-sound'
src = Path(sys.argv[1])

labels = list(csv.DictReader(open(src / 'BirdNET+_V3.0_Global_10K_Labels.csv', encoding='utf-8')))
keep = [r for r in labels if r['taxon_group'] == 'Amphibia'
        and (r['scientific_name'].split()[0] in GENERA or r['scientific_name'] == 'Rhinella marina')]
rows = [int(r['ix']) for r in keep]

model = onnx.load(src / 'BirdNET+_V3.0_Global_10K_FP16_BNL.onnx')
g = model.graph
for init in g.initializer:
    if init.dims and init.dims[0] == len(labels):
        init.CopyFrom(numpy_helper.from_array(numpy_helper.to_array(init)[rows], init.name))
    else:
        a = numpy_helper.to_array(init)
        if a.dtype == np.int64 and a.size and (a == len(labels)).any():
            init.CopyFrom(numpy_helper.from_array(np.where(a == len(labels), len(rows), a), init.name))
for o in list(g.output):
    if o.name == 'embeddings':
        g.output.remove(o)
    else:
        o.type.tensor_type.shape.dim[1].dim_value = len(rows)
del g.value_info[:]
model.producer_name = 'BirdNET+ V3.0.1 BNL, cut to Australian frogs for Herp Finder'
onnx.checker.check_model(model)
OUT.mkdir(parents=True, exist_ok=True)
onnx.save(model, OUT / 'frogs.onnx')
(OUT / 'labels.json').write_text(json.dumps([{'name': r['scientific_name'], 'inat': int(r['inat_id'] or 0)} for r in keep], indent=1) + '\n')
print(len(rows), 'frogs,', round((OUT / 'frogs.onnx').stat().st_size / 1e6, 1), 'MB')
