import type { KeyboardEvent } from 'react';
import { ArtTile } from './ArtTile';
import { ProtectedArtworkDisplay } from './ProtectedArtworkDisplay';
import { ProfileAvatar } from './ProfileAvatar';
import { AuthorRoleBadge } from './AuthorRoleBadge';
import { Icon } from '../../assets/icons';
import type { ArtworkPost } from '../../data/mockData';

interface ArtworkCardProps {
  post: ArtworkPost;
  onOpen: (id: string) => void;
  onOpenArtistProfile: (post: ArtworkPost) => void;
  onToggleLike: (id: string) => void | Promise<void>;
  isPlatformOwner?: boolean;
  likePending?: boolean;
  likeError?: string;
}

/**
 * A single tile in the Discover masonry grid. The whole tile opens the
 * artwork detail view; the heart is a nested interactive control so it needs
 * its own click handler with stopPropagation (a real <button> can't nest
 * inside another <button>, so the tile itself is a keyboard-accessible div).
 */
export function ArtworkCard({
  post,
  onOpen,
  onOpenArtistProfile,
  onToggleLike,
  isPlatformOwner = false,
  likePending = false,
  likeError,
}: ArtworkCardProps) {
  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target instanceof HTMLElement && e.target.closest('button, a, [role="button"]')) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onOpen(post.id);
    }
  };

  return (
    <div
      className="artwork-card"
      role="button"
      tabIndex={0}
      onClick={() => onOpen(post.id)}
      onKeyDown={handleKeyDown}
      aria-label={`Open artwork by ${post.artistName}`}
    >
      <ArtTile
        variant={post.image}
        style={{
          width: '100%',
          aspectRatio: post.isSupabase && post.previewUrl ? undefined : post.aspectRatio,
        }}
      >
        {post.previewUrl && (
          <ProtectedArtworkDisplay
            src={post.previewUrl}
            alt={`${post.title ?? 'Protected artwork'} by ${post.artistName}`}
            settings={post.protectionSettings}
            fitMode={post.isSupabase ? 'contain' : 'cover'}
          />
        )}
        <div className="artwork-thumb-overlay">
          <button
            type="button"
            className="artwork-thumb-artist"
            aria-label={`Open ${post.artistName}'s profile`}
            disabled={!post.artistId}
            onClick={(event) => {
              event.stopPropagation();
              onOpenArtistProfile(post);
            }}
          >
            <ProfileAvatar
              className="avatar avatar-xs"
              imageUrl={post.avatarDataUrl}
              initials={post.artistInitials}
              style={post.avatarStyle}
              ariaHidden
            />
            <span className="artwork-thumb-artist-copy">
              <span className="artwork-thumb-artist-name">{post.artistName}</span>
              <span className="artwork-thumb-artist-handle">{post.artistHandle}</span>
            </span>
            <AuthorRoleBadge isPlatformOwner={isPlatformOwner} />
          </button>
          <div className="artwork-thumb-actions">
            <button
              type="button"
              className="artwork-like-btn"
              aria-pressed={post.liked}
              aria-label={post.liked ? 'Unlike artwork' : 'Like artwork'}
              disabled={likePending}
              onClick={(e) => {
                e.stopPropagation();
                void onToggleLike(post.id);
              }}
            >
              <Icon
                name="heart"
                style={{
                  width: 13,
                  height: 13,
                  stroke: post.liked ? 'var(--ag-coral)' : '#fff',
                  fill: post.liked ? 'var(--ag-coral)' : 'none',
                }}
              />
              {post.likes}
            </button>
            <span className="artwork-comment-pill" aria-label={`${post.commentCount ?? post.comments.length} comments`}>
              <Icon name="chat" style={{ width: 13, height: 13, stroke: '#fff' }} />
              {post.commentCount ?? post.comments.length}
            </span>
          </div>
        </div>
      </ArtTile>
      {post.isSupabase && (
        <div className="artwork-real-caption">
          <strong>{post.title}</strong>
          <span>{post.category}</span>
        </div>
      )}
      {likeError && <div className="artwork-engagement-error" role="alert">{likeError}</div>}
    </div>
  );
}
