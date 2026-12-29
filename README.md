# concurrency-limit-benchmark

Can the number of jobs to run at the same time be calculated from two numbers, before trying many values? And what is lost when the limit is set far above it?

## The calculation under test

    limit = jobs the bottleneck can finish per second × time of one job when it runs alone

This is the saturation point of the asymptotic bounds for a closed system (Lazowska et al., *Quantitative System Performance*, 1984, chapter 5). For a program whose own CPUs are the bottleneck it is the same as `CPUs × (1 + wait time / compute time)`.

## What is measured

A fixed number of workers (the limit) repeat one job. Nothing else is in the queue in front of them.

- `cpu-fixed`: call a local server that answers after 90 ms, then compute for about 10 ms. The program has 2 CPUs. Expected ceiling: about 200 per second. Calculated limit: about 20.
- `cpu-varied`: the same, but the 90 ms is the mean of an exponential distribution.
- `partner`: almost no computing. The called server takes 160 ms on the way and 40 ms of work, 2 jobs at a time, so it can finish 50 per second. Calculated limit: 10.
- `postgres`: PostgreSQL 19 with 2 CPUs. One query adds up 40,000 rows that are in memory. The calculated limit is close to 2, the number of CPUs.

The two measured CPUs are on two different physical cores. The local server and the load generator use the remaining CPUs. The server for `partner` and the computing loop are artificial; `postgres` is a real program.

## Decided before measuring

The one-job run of the same machine gives the time of one job and the CPU time per job. From these come the ceiling and the calculated limit. A statement is used only if it holds on every machine.

- **A.** Up to half of the calculated limit, jobs per second grow in proportion to the limit (within 15%).
- **B.** From about twice the calculated limit, jobs per second are at least 85% of the best value. A fall below that is reported.
- **C.** From about twice the calculated limit, the time of one job is `limit ÷ ceiling` (within 15%).
- How close the calculated limit itself comes to the best value is reported, without a criterion.

Two runs of the same condition are included in every kind. Differences smaller than that are not used.

## How it is measured

Each GitHub-hosted runner measures every limit of one kind in a shuffled order: 10 seconds of warm-up, then 120 seconds. 5 x64 and 5 arm64 machines per kind. Limits are compared within a machine; kinds are not compared with each other. Start the `benchmark` workflow to run it. `python3 summarize.py results/<run>/*.json` prints the tables and every value outside the criteria.

## Changed after the trial run

The trial (10 seconds per condition, not used as evidence) measured all four kinds on one machine. For the main run each kind got its own machine to shorten the wait. The criteria did not change.

## Results

Run [52456075509](https://github.com/linto-dev-lab/concurrency-limit-benchmark/actions/runs/52456075509), 2026-12-29: 5 x64 and 5 arm64 machines per kind. Raw data and tables are in `results/52456075509/`. **No value was outside criteria A, B and C.** Medians of 10 machines:

| kind | calculated limit | at the calculated limit | about twice | far above |
| --- | --- | --- | --- | --- |
| `cpu-fixed` | 19.4 | 20: 198.0/s, 101 ms | 40: 199.0/s, 201 ms | 320: 198.8/s, 1,610 ms |
| `cpu-varied` | 19.4 | 20: 180.7/s, 111 ms | 40: 198.9/s, 201 ms | 320: 198.7/s, 1,610 ms |
| `partner` | 10.0 | 10: 49.4/s, 203 ms | 20: 49.5/s, 405 ms | 160: 49.4/s, 3,238 ms |
| `postgres` | 2.0 | 2: 618/s, 3.2 ms | 4: 617/s, 6.5 ms | 100: 595/s, 168 ms |

- The calculated limit reached 96-100% of the best rate where the waiting time is constant, and 90-92% where it varies (`cpu-varied`). Twice the limit gave the remaining 10% and doubled the time of one job.
- `cpu-varied`, 20 to 320: 1.09-1.11 times the rate, 14.4-14.7 times the time of one job. At 320, 2.5-5.3% of the jobs finished within 1 second.
- `postgres`, 2 to 100 connections: 0.91-0.99 times the rate, 50-55 times the time of one query. The rate itself differs between machines (470-921 per second), so only ratios within a machine are used.
- Repeating a condition on the same machine gave 0.93-1.01 of the first run. The small falls above the calculated limit are not larger than that, so they are not used.

## What this cannot say

- The amount of CPU time per job hardly changes with the limit here. Where jobs fight over the same rows or locks, more jobs make each one more expensive, and the best limit is lower than the calculated one. See `pg-connection-scaling-benchmark`.
- "Within 1 second" counts jobs that finished in time. No job is cancelled.
- The machines are virtual machines and the load comes from the same machine.
