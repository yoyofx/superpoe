import { useState } from 'react'
import { useTreeStore } from '@/store/treeStore'
import { useTranslation } from '@/i18n/useTranslation'
import { importPobBuildCode } from '@/engine/importPobBuildCode'

interface ImportPanelProps {
  embedded?: boolean
}



/**

 * ImportPanel — PoB2 构建编码串导入

 *

 * 输入 PoB2 的 export code -> 前端解码 -> 高亮已分配节点

 */

export function ImportPanel({ embedded = false }: ImportPanelProps) {
  const { t } = useTranslation()

  const [code, setCode] = useState('')

  const [loading, setLoading] = useState(false)

  const [error, setError] = useState<string | null>(null)

  const [result, setResult] = useState<{

    nodeCount: number

    treeVersion: string

  } | null>(null)



  const clearAllocatedNodes = useTreeStore((s) => s.clearAllocatedNodes)



  const handleImport = async () => {

    const trimmed = code.trim()

    if (!trimmed) return



    setLoading(true)

    setError(null)

    setResult(null)



    try {
      setResult(await importPobBuildCode(trimmed))

    } catch (err: unknown) {

      setError(err instanceof Error ? err.message : String(err))

    } finally {

      setLoading(false)

    }

  }



  const handleClear = () => {

    setCode('')

    setError(null)

    setResult(null)

    clearAllocatedNodes()

  }



  const handleKeyDown = (e: React.KeyboardEvent) => {

    if (e.key === 'Enter' && !e.shiftKey) {

      e.preventDefault()

      handleImport()

    }

  }



  const panelClass = embedded
    ? 'w-[420px] bg-[#070707]/95 backdrop-blur rounded-lg border border-[#1c1c1c] p-4 shadow-xl'
    : 'absolute bottom-4 right-4 z-20 bg-[#070707]/90 backdrop-blur rounded-lg border border-[#1c1c1c] p-4 w-96 shadow-xl'

  return (

    <div className={panelClass}>

      <div className="flex items-center justify-between mb-2">

        <h3 className="text-sm font-semibold text-gray-300">{t('import.title')}</h3>

        <button

          onClick={handleClear}

          className="text-xs text-gray-500 hover:text-gray-300 transition-colors"

        >

          {t('import.clear')}

        </button>

      </div>



      <textarea

        value={code}

        onChange={(e) => {

          setCode(e.target.value)

          setError(null)

          setResult(null)

        }}

        onKeyDown={handleKeyDown}

        placeholder={t('import.placeholder')}

        rows={3}

        className="w-full bg-[#060606] border border-[#1f1f1f] rounded px-3 py-2 text-sm text-gray-200 placeholder-gray-500 focus:outline-none focus:border-[#989898] resize-none font-mono"

      />



      <div className="flex items-center justify-between mt-2">

        <button

          onClick={handleImport}

          disabled={loading || !code.trim()}

          className="px-4 py-1.5 border border-[#4e4e4e] bg-[#191919] hover:bg-[#212121] disabled:border-[#181818] disabled:bg-[#0c0c0c] disabled:text-[#6a6a6a] text-[#f3f3f3] text-sm rounded transition-colors"

        >

          {loading ? t('import.decoding') : t('import.button')}

        </button>



        {result && (

          <span className="text-xs text-green-400">

            {t('import.nodesLoaded', { count: result.nodeCount })}

          </span>

        )}

      </div>



      {error && (

        <p className="mt-2 text-xs text-red-400 break-words">{error}</p>

      )}

    </div>

  )

}

