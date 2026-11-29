import React, { useState } from 'react';
import { Plus, Archive, RotateCcw, Trash2, Edit2, Tag as TagIcon } from 'lucide-react';
import { useData } from '../../context/DataContext';
import { useAuthProfile } from '../../context/AuthProfileContext';
import { Tag } from '../../types/tag';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { TagFormModal } from './TagFormModal';
import { clsx } from 'clsx';
import { getAlphaColor, sanitizeHexColor } from '../../utils/colors';

export const TagManager: React.FC = () => {
  const { tags, sessions, archiveTag, unarchiveTag, deleteTag } = useData();
  const {
    isAuthenticated,
    isExpectingCloudSession,
    isCloudUserHydrating,
    isCloudWriteBlocked,
    cloudSnapshot,
    convexSync,
  } = useAuthProfile();
  const isTagsSkeleton = isCloudUserHydrating && !cloudSnapshot?.tags;
  const isSessionsLoading =
    isCloudWriteBlocked ||
    (isExpectingCloudSession &&
      isAuthenticated &&
      convexSync.convexSessions === undefined &&
      convexSync.isConvexConnected);

  const [activeTab, setActiveTab] = useState<'active' | 'archived'>('active');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [tagToEdit, setTagToEdit] = useState<Tag | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);

  const activeTags = tags.filter((t) => !t.isArchived);
  const archivedTags = tags.filter((t) => t.isArchived);

  // Count sessions per tag
  const getSessionCountForTag = (tagId: string) => {
    return sessions.filter((s) => s.tagId === tagId && s.sessionType === 'WORK').length;
  };

  const handleEdit = (tag: Tag) => {
    if (isCloudWriteBlocked) return;
    setTagToEdit(tag);
    setIsModalOpen(true);
  };

  const handleCreateNew = () => {
    if (isCloudWriteBlocked) return;
    setTagToEdit(null);
    setIsModalOpen(true);
  };

  const currentList = activeTab === 'active' ? activeTags : archivedTags;

  return (
    <div className="w-full max-w-4xl mx-auto py-6 px-4 flex flex-col gap-6">
      {/* Top Action Bar */}
      <div className="flex flex-row sm:flex-row items-center justify-between gap-4 pb-2">
        <div>
          <h2 className="text-2xl font-bold text-md-on-surface">Tags</h2>
        </div>
        <Button
          onClick={handleCreateNew}
          disabled={isCloudWriteBlocked}
          variant="filled"
          className="shadow-xs"
        >
          <Plus className="w-4 h-4 mr-1.5" />
          <span>New Tag</span>
        </Button>
      </div>

      {/* Tabs: Active vs Archived */}
      <div className="flex items-center gap-2 border-b border-md-outline-variant/30 pb-1">
        <button
          onClick={() => setActiveTab('active')}
          className={clsx(
            'flex items-center gap-2 min-h-[48px] md:min-h-0 px-5 py-2.5 md:px-4 md:py-2 text-sm font-semibold border-b-2 transition-all -mb-[5px]',
            activeTab === 'active'
              ? 'border-md-primary text-md-primary'
              : 'border-transparent text-md-on-surface-variant hover:text-md-on-surface'
          )}
        >
          <span>Active</span>
          <span className="text-xs px-2 py-0.5 rounded-full bg-md-surface-container font-medium">
            {isTagsSkeleton ? '–' : activeTags.length}
          </span>
        </button>

        <button
          onClick={() => setActiveTab('archived')}
          className={clsx(
            'flex items-center gap-2 min-h-[48px] md:min-h-0 px-5 py-2.5 md:px-4 md:py-2 text-sm font-semibold border-b-2 transition-all -mb-[5px]',
            activeTab === 'archived'
              ? 'border-md-primary text-md-primary'
              : 'border-transparent text-md-on-surface-variant hover:text-md-on-surface'
          )}
        >
          <span>Archived</span>
          <span className="text-xs px-2 py-0.5 rounded-full bg-md-surface-container font-medium">
            {isTagsSkeleton ? '–' : archivedTags.length}
          </span>
        </button>
      </div>

      {/* Tags List */}
      {isTagsSkeleton && currentList.length === 0 ? (
        <div
          className="grid grid-cols-1 md:grid-cols-2 gap-3.5"
          aria-busy="true"
          aria-label="Loading tags"
        >
          {[0, 1, 2].map((idx) => (
            <div
              key={idx}
              className="p-4 rounded-3xl bg-md-surface-container-low border border-md-outline-variant/20 flex items-center gap-3.5 animate-pulse"
            >
              <div className="w-10 h-10 rounded-2xl bg-md-surface-container-highest shrink-0" />
              <div className="flex-1 space-y-2">
                <div className="h-4 w-28 rounded-full bg-md-surface-container-highest" />
                <div className="h-3 w-36 rounded-full bg-md-surface-container-highest/70" />
              </div>
            </div>
          ))}
        </div>
      ) : currentList.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-16 text-center border-2 border-dashed border-md-outline-variant/40 rounded-3xl p-6">
          <div className="w-12 h-12 rounded-2xl bg-md-surface-container flex items-center justify-center text-md-outline mb-3">
            {activeTab === 'active' ? <TagIcon className="w-6 h-6" /> : <Archive className="w-6 h-6" />}
          </div>
          <h3 className="text-base font-bold text-md-on-surface">
            {activeTab === 'active' ? 'No active tags yet' : 'No archived tags'}
          </h3>
          <p className="text-xs text-md-on-surface-variant max-w-sm mt-1 mb-4">
            {activeTab === 'active'
              ? 'Create tags to organize and track focus time across different activities.'
              : 'Archived tags are hidden from the timer while keeping your stats intact. You can delete or restore them here.'}
          </p>
          {activeTab === 'active' && (
            <Button
              onClick={handleCreateNew}
              disabled={isCloudWriteBlocked}
              variant="tonal"
              size="sm"
            >
              <Plus className="w-4 h-4 mr-1.5" />
              <span>Create First Tag</span>
            </Button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {currentList.map((tag) => {
            const count = getSessionCountForTag(tag.id);
            return (
              <div
                key={tag.id}
                className="group p-4 rounded-3xl bg-md-surface-container-low border border-md-outline-variant/30 hover:border-md-primary/40 transition-all flex items-center justify-between shadow-xs hover:shadow-elevation-1"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <div
                    className="w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 shadow-xs"
                    style={{ backgroundColor: getAlphaColor(tag.color, '25'), border: `1.5px solid ${sanitizeHexColor(tag.color)}` }}
                  >
                    <span
                      className="w-3.5 h-3.5 rounded-full"
                      style={{ backgroundColor: sanitizeHexColor(tag.color) }}
                    />
                  </div>

                  <div className="min-w-0">
                    <h4 className="text-sm font-bold text-md-on-surface truncate">
                      {tag.name}
                    </h4>
                    <p className="text-[11px] text-md-on-surface-variant">
                      {isSessionsLoading
                        ? 'Syncing sessions...'
                        : `${count} focus session${count === 1 ? '' : 's'} logged`}
                    </p>
                  </div>
                </div>

                {/* Actions: Active tags can only be Edited or Archived. Deletion is reserved for Archived tags. */}
                <div className="flex items-center gap-1">
                  {activeTab === 'active' ? (
                    <>
                      <button
                        onClick={() => handleEdit(tag)}
                        disabled={isCloudWriteBlocked}
                        className="w-11 h-11 md:w-9 md:h-9 flex items-center justify-center rounded-xl text-md-on-surface-variant hover:text-md-primary hover:bg-md-surface-container transition-colors shrink-0 disabled:opacity-40 disabled:pointer-events-none"
                        title="Edit Tag"
                        aria-label="Edit Tag"
                      >
                        <Edit2 className="w-5 h-5 md:w-4.5 md:h-4.5" />
                      </button>

                      <button
                        onClick={() => {
                          if (isCloudWriteBlocked) return;
                          void archiveTag(tag.id).catch((err) =>
                            console.warn('Failed to archive tag:', err)
                          );
                        }}
                        disabled={isCloudWriteBlocked}
                        className="w-11 h-11 md:w-9 md:h-9 flex items-center justify-center rounded-xl text-md-on-surface-variant hover:text-amber-600 hover:bg-amber-500/10 transition-colors shrink-0 disabled:opacity-40 disabled:pointer-events-none"
                        title="Archive Tag (Move to archived list before deleting)"
                        aria-label="Archive Tag"
                      >
                        <Archive className="w-5 h-5 md:w-4.5 md:h-4.5" />
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        onClick={() => {
                          if (isCloudWriteBlocked) return;
                          void unarchiveTag(tag.id).catch((err) =>
                            console.warn('Failed to restore tag:', err)
                          );
                        }}
                        disabled={isCloudWriteBlocked}
                        className="w-11 h-11 md:w-9 md:h-9 flex items-center justify-center rounded-xl text-md-on-surface-variant hover:text-emerald-600 hover:bg-emerald-500/10 transition-colors shrink-0 disabled:opacity-40 disabled:pointer-events-none"
                        title="Restore Tag"
                        aria-label="Restore Tag"
                      >
                        <RotateCcw className="w-5 h-5 md:w-4.5 md:h-4.5" />
                      </button>

                      <button
                        onClick={() => {
                          if (isCloudWriteBlocked) return;
                          setDeleteConfirmId(tag.id);
                        }}
                        disabled={isCloudWriteBlocked}
                        className="w-11 h-11 md:w-9 md:h-9 flex items-center justify-center rounded-xl text-md-on-surface-variant hover:text-md-error hover:bg-md-error/10 transition-colors shrink-0 disabled:opacity-40 disabled:pointer-events-none"
                        title="Delete Tag Permanently"
                        aria-label="Delete Tag Permanently"
                      >
                        <Trash2 className="w-5 h-5 md:w-4.5 md:h-4.5" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Delete Confirmation Modal */}
      <Modal
        isOpen={!!deleteConfirmId}
        onClose={() => setDeleteConfirmId(null)}
        title="Delete Tag"
      >
        <p className="text-xs text-md-on-surface-variant mb-5 leading-relaxed">
          This will permanently delete this tag. Completed sessions associated with this tag will become "Unassigned".
        </p>
        <div className="flex items-center justify-end gap-2">
          <Button
            variant="text"
            size="sm"
            onClick={() => setDeleteConfirmId(null)}
          >
            Cancel
          </Button>
          <Button
            variant="filled"
            size="sm"
            disabled={isCloudWriteBlocked}
            className="bg-md-error text-white hover:bg-red-700"
            onClick={async () => {
              if (!deleteConfirmId || isCloudWriteBlocked) return;
              try {
                await deleteTag(deleteConfirmId);
              } catch (err) {
                console.warn('Failed to delete tag:', err);
              } finally {
                setDeleteConfirmId(null);
              }
            }}
          >
            Delete Tag
          </Button>
        </div>
      </Modal>

      {/* Create / Edit Tag Modal */}
      <TagFormModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        tagToEdit={tagToEdit}
      />
    </div>
  );
};
