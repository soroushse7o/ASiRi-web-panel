create table if not exists aether_storage (
  storage_key varchar(255) primary key,
  value text not null,
  updated_at timestamp not null default current_timestamp on update current_timestamp
) engine=innodb;
