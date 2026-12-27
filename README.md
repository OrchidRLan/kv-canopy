# KV Canopy

**Would identical prompt prefixes keep this burst of requests inside the KV budget?** Replay token counts locally and compare two page allocation policies. One command produces a chart, a machine-readable timeline, or an exit status for a capacity check. No prompt text, server, packages or GPU needed.

![Synthetic replay of a 48 MiB KV budget. Private peak 53.44 MiB. Shared peak 37.50 MiB.](examples/replay.svg)

## Reproduce the chart

Use Node.js 22+ from the repository root.

```sh
node cli.js examples/qwen.json examples/trace.json --budget-mib 48
node cli.js examples/qwen.json examples/trace.json --budget-mib 48 --svg > replay.svg
node cli.js examples/qwen.json examples/trace.json --budget-mib 48 --policy private --json
```

The last command intentionally exits 1. Both policies are always computed. `--policy` selects which one sets the exit code. The default is `shared`. Exit 0 means every event fit, 1 indicates a budget breach and 2 indicates invalid input.

The example uses the [published Qwen2.5-0.5B geometry](https://huggingface.co/Qwen/Qwen2.5-0.5B/blob/main/config.json) and a [synthetic help desk trace](examples/trace.json). Four requests reference the same 768-token manual and one is unrelated. The two peaks occur at different times.

| Policy | Peak pages | Peak MiB | Peak time | First breach | Time over |
| --- | ---: | ---: | ---: | ---: | ---: |
| Private | 285 | 53.44 | 650 ms | 430 ms | 310 ms |
| Shared | 200 | 37.50 | 1,130 ms | none | 0 ms |

## Bring a trace

Pass a local decoder config as the first argument and a JSON array as the second. `at` is nondecreasing integer milliseconds. Events with equal timestamps execute in file order. A spike at the same instant can still fail the check. Time integrals stop at the last event by default. If requests remain open, the CLI warns on stderr. For a known observation end, pass `--until-ms 2000` to hold the last allocation until timestamp 2,000 ms. This extends the chart and durations without inventing a close. Do not extrapolate beyond the actual observation window.

```json
[
  {"at":0, "op":"open", "id":"a", "tokens":96, "prefix":"docs-v1","prefixTokens":63},
  {"at":5, "op":"open", "id":"b", "tokens":72, "prefix":"docs-v1","prefixTokens":63},
  {"at":12,"op":"append","id":"a","tokens":25},
  {"at":24,"op":"close","id":"a"},
  {"at":30,"op":"close","id":"b"}
]
```

- `open` allocates a prompt. `append` adds tokens. `close` releases the sequence. Aggregate generation steps only at the time resolution you can tolerate.
- Omit both prefix fields for unique prompts. Supply an **opaque group label** only for identical token prefixes with identical execution context, including adapter, media and isolation domain. Canopy trusts your labels. A label must always have the same prefix length.
- In shared mode, the 63-token prefix above saves three 16-token pages while both sequences are live. Each sequence owns its tail. The last close releases the shared pages. This follows the [full-block rule in vLLM](https://docs.vllm.ai/en/latest/design/prefix_caching/) and assumes perfect availability. It ignores idle cache retention, eviction and prefill races.
- `--json` reports both page counts after each event, the sum of logical tokens, unused tail slots and page-milliseconds. It omits IDs and labels. Timing and counts may still be sensitive.

## Memory model

KV bytes per token = 2 × layers × KV heads × head dimension × bytes per element. The example gives 2 × 24 × 2 × 64 × 2 = 12,288 bytes. A page holds `--block 16` tokens and costs 192 KiB. `--bytes` accepts 1, 2 (default) or 4. `--budget-mib` defaults to 1024 and is rounded down to whole pages for admission. The dashed line marks usable capacity.

Use the part of device memory **left for KV** after weights, runtime overhead and working buffers. This is a single-device full-attention estimate for supported Llama, Qwen2 or Mistral geometry. Hybrid layers, active sliding windows, parallel sharding, allocator metadata, quantization scales and scheduling behavior are outside the model. Context length is capped by the config. See [Transformers cache strategies](https://huggingface.co/docs/transformers/en/kv_cache) before applying it to a real deployment. Measure on your target runtime before making capacity commitments.

## Check the implementation

`node --test` includes a deterministic 2,000-event comparison with a separate page-set implementation, exact-budget boundaries, malformed traces and CLI exit codes. CI also regenerates the SVG and compares it byte for byte.

## 中文速用

在 Node.js 22 以上运行第一条示例命令。把模型配置和请求事件换成自己的 JSON，使用 `--budget-mib` 指定扣除权重、临时缓冲等开销后留给 KV 的预算。每个前缀标签只能对应同一隔离域内完全一致的 token 序列。示例来自合成请求，实际部署仍需在目标推理引擎上实测。
