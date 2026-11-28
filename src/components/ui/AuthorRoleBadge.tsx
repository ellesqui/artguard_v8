import { Icon } from '../../assets/icons';

export function AuthorRoleBadge({ isPlatformOwner = false }: { isPlatformOwner?: boolean }) {
  const label = isPlatformOwner ? 'Admin' : 'Artist';

  return (
    <span
      className={`author-role-badge${isPlatformOwner ? ' author-role-badge--admin' : ''}`}
      aria-label={`${label} account`}
      title={`${label} account`}
    >
      {label}
      {isPlatformOwner && <Icon name="check-circle" />}
    </span>
  );
}
