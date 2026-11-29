import { useCallback, useEffect, useState } from 'react'
import { apiGet } from './api'

export function useApiGet<T>(path: string, fallback: T) {
  const [data, setData] = useState<T>(fallback)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [nonce, setNonce] = useState(0)

  useEffect(() => {
    let active = true
    setLoading(true)
    setError(null)
    apiGet<T>(path)
      .then((result) => {
        if (active) {
          setData(result.data)
          setError(null)
        }
      })
      .catch((err: Error) => {
        if (active) setError(err.message)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => { active = false }
  }, [path, nonce])

  const retry = useCallback(() => setNonce((value) => value + 1), [])

  return { data, loading, error, retry }
}
