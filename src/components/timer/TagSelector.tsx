import React from 'react';
import { useData } from '../../context/DataContext';
import { TagSelectDropdown } from '../tags/TagSelectDropdown';

interface TagSelectorProps {
  isSkeleton?: boolean;
  disabled?: boolean;
}

export const TagSelector: React.FC<TagSelectorProps> = ({
  isSkeleton = false,
  disabled = false,
}) => {
  const { activeTagId, setActiveTagId } = useData();

  return (
    <TagSelectDropdown
      selectedTagId={activeTagId}
      onSelectTagId={setActiveTagId}
      variant="timer"
      isSkeleton={isSkeleton}
      disabled={disabled}
    />
  );
};
