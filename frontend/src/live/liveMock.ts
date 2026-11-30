// Thin re-export shim (dedup-ux round §1): the live simulation and all
// mock data now live in ../mockData.ts, the single mock source.
// This file stays so existing imports (`./liveMock`, `../live/liveMock`)
// keep working unchanged.
export * from '../mockData'
