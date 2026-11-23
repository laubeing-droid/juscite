import type { ReactElement } from 'react'
import { DocumentWritingEditor } from './DocumentWritingEditor'
import { useDocumentWriting } from './DocumentWritingContext'
import { DocumentWritingWorkflowPanel } from './DocumentWritingWorkflowPanel'

export function DocumentWritingView(): ReactElement {
  const documentWriting = useDocumentWriting()

  return (
    <div className="flex h-full min-h-0 flex-1">
      <div className="flex min-h-0 flex-1 flex-col bg-[var(--ds-main)]">
        <DocumentWritingEditor
          template={documentWriting.activeTemplate}
          fieldValues={documentWriting.fieldValues}
          generatedContent={documentWriting.generatedContent}
          generating={documentWriting.generating}
          error={documentWriting.error}
          onFieldChange={documentWriting.handleFieldChange}
          onGeneratedContentChange={documentWriting.handleGeneratedContentChange}
          onGenerate={() => void documentWriting.handleGenerate()}
          onNewDocument={documentWriting.handleNewDocument}
          uploadedMaterials={documentWriting.uploadedMaterials}
          onAddMaterial={(file) => void documentWriting.handleAddMaterial(file)}
          onRemoveMaterial={documentWriting.handleRemoveMaterial}
          onUpdateInstruction={documentWriting.setInstruction}
          instruction={documentWriting.instruction}
        />
      </div>

      <DocumentWritingWorkflowPanel />
    </div>
  )
}
