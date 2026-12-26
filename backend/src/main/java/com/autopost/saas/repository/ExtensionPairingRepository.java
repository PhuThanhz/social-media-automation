package com.autopost.saas.repository;

import com.autopost.saas.entity.ExtensionPairing;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.Optional;

@Repository
public interface ExtensionPairingRepository extends JpaRepository<ExtensionPairing, Long> {
    Optional<ExtensionPairing> findByTokenHash(String tokenHash);

    List<ExtensionPairing> findByUserIdOrderByIdDesc(Long userId);
}
