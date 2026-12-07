import { MergePanel } from './DataCheck'

// 助理用的“合并重复房源”页：只能合并分配给自己的房源
export default function MergePage() {
  return (
    <div>
      <h1>合并重复房源</h1>
      <MergePanel mineOnly />
    </div>
  )
}
