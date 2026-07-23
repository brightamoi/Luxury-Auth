const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("ProvenanceRegistry", function () {
  let registry;
  let owner, verifier, seller, buyer1, buyer2, outsider;

  const SAMPLE_ITEM = {
    brand: "Rolex",
    model: "Submariner 116610LN",
    serialHash: ethers.keccak256(ethers.toUtf8Bytes("REAL-SERIAL-12345")),
    metadataURI: "ipfs://QmExampleHashForPhotosAndDocs",
  };

  beforeEach(async function () {
    [owner, verifier, seller, buyer1, buyer2, outsider] = await ethers.getSigners();

    const ProvenanceRegistry = await ethers.getContractFactory("ProvenanceRegistry");
    registry = await ProvenanceRegistry.deploy();
    await registry.waitForDeployment();
  });

  describe("Deployment", function () {
    it("sets the deployer as owner", async function () {
      expect(await registry.owner()).to.equal(owner.address);
    });

    it("authorizes the deployer as a verifier by default", async function () {
      expect(await registry.authorizedVerifiers(owner.address)).to.equal(true);
    });

    it("starts with zero registered items", async function () {
      expect(await registry.totalItems()).to.equal(0);
    });
  });

  describe("Verifier management", function () {
    it("allows the owner to authorize a new verifier", async function () {
      await expect(registry.setVerifier(verifier.address, true))
        .to.emit(registry, "VerifierUpdated")
        .withArgs(verifier.address, true);

      expect(await registry.authorizedVerifiers(verifier.address)).to.equal(true);
    });

    it("allows the owner to revoke a verifier", async function () {
      await registry.setVerifier(verifier.address, true);
      await registry.setVerifier(verifier.address, false);
      expect(await registry.authorizedVerifiers(verifier.address)).to.equal(false);
    });

    it("reverts if a non-owner tries to set a verifier", async function () {
      await expect(
        registry.connect(outsider).setVerifier(verifier.address, true)
      ).to.be.revertedWithCustomError(registry, "OwnableUnauthorizedAccount");
    });
  });

  describe("registerItem", function () {
    it("registers a new item and assigns an incrementing id", async function () {
      const tx = await registry.registerItem(
        SAMPLE_ITEM.brand,
        SAMPLE_ITEM.model,
        SAMPLE_ITEM.serialHash,
        SAMPLE_ITEM.metadataURI,
        seller.address
      );

      await expect(tx)
        .to.emit(registry, "ItemRegistered")
        .withArgs(1, owner.address, SAMPLE_ITEM.brand, SAMPLE_ITEM.model);

      expect(await registry.totalItems()).to.equal(1);

      const item = await registry.getItem(1);
      expect(item.brand).to.equal(SAMPLE_ITEM.brand);
      expect(item.model).to.equal(SAMPLE_ITEM.model);
      expect(item.serialHash).to.equal(SAMPLE_ITEM.serialHash);
      expect(item.metadataURI).to.equal(SAMPLE_ITEM.metadataURI);
      expect(item.mintedBy).to.equal(owner.address);
      expect(item.flaggedCounterfeit).to.equal(false);
    });

    it("sets the initial owner as the first entry in ownership history", async function () {
      await registry.registerItem(
        SAMPLE_ITEM.brand,
        SAMPLE_ITEM.model,
        SAMPLE_ITEM.serialHash,
        SAMPLE_ITEM.metadataURI,
        seller.address
      );

      expect(await registry.getCurrentOwner(1)).to.equal(seller.address);

      const history = await registry.getOwnershipHistory(1);
      expect(history.length).to.equal(1);
      expect(history[0].owner).to.equal(seller.address);
      expect(history[0].note).to.equal("Initial registration");
    });

    it("increments item ids correctly across multiple registrations", async function () {
      await registry.registerItem(
        SAMPLE_ITEM.brand,
        SAMPLE_ITEM.model,
        SAMPLE_ITEM.serialHash,
        SAMPLE_ITEM.metadataURI,
        seller.address
      );
      await registry.registerItem(
        "Hermes",
        "Birkin 30",
        ethers.keccak256(ethers.toUtf8Bytes("ANOTHER-SERIAL-999")),
        "ipfs://QmAnotherHash",
        seller.address
      );

      expect(await registry.totalItems()).to.equal(2);
      const item2 = await registry.getItem(2);
      expect(item2.brand).to.equal("Hermes");
    });

    it("reverts if called by a non-authorized address", async function () {
      await expect(
        registry
          .connect(outsider)
          .registerItem(
            SAMPLE_ITEM.brand,
            SAMPLE_ITEM.model,
            SAMPLE_ITEM.serialHash,
            SAMPLE_ITEM.metadataURI,
            seller.address
          )
      ).to.be.revertedWith("Not an authorized verifier");
    });

    it("allows a newly authorized verifier to register items", async function () {
      await registry.setVerifier(verifier.address, true);

      await expect(
        registry
          .connect(verifier)
          .registerItem(
            SAMPLE_ITEM.brand,
            SAMPLE_ITEM.model,
            SAMPLE_ITEM.serialHash,
            SAMPLE_ITEM.metadataURI,
            seller.address
          )
      ).to.emit(registry, "ItemRegistered");
    });
  });

  describe("transferOwnership", function () {
    beforeEach(async function () {
      await registry.registerItem(
        SAMPLE_ITEM.brand,
        SAMPLE_ITEM.model,
        SAMPLE_ITEM.serialHash,
        SAMPLE_ITEM.metadataURI,
        seller.address
      );
    });

    it("allows the current owner to transfer to a new owner", async function () {
      await expect(
        registry.connect(seller).transferOwnership(1, buyer1.address, "Sold via Depop")
      )
        .to.emit(registry, "OwnershipTransferred")
        .withArgs(1, seller.address, buyer1.address, "Sold via Depop");

      expect(await registry.getCurrentOwner(1)).to.equal(buyer1.address);
    });

    it("appends to ownership history rather than overwriting it", async function () {
      await registry.connect(seller).transferOwnership(1, buyer1.address, "Sold via Depop");
      await registry.connect(buyer1).transferOwnership(1, buyer2.address, "Sold via eBay");

      const history = await registry.getOwnershipHistory(1);
      expect(history.length).to.equal(3);
      expect(history[0].owner).to.equal(seller.address);
      expect(history[1].owner).to.equal(buyer1.address);
      expect(history[2].owner).to.equal(buyer2.address);
      expect(await registry.getCurrentOwner(1)).to.equal(buyer2.address);
    });

    it("allows an authorized verifier to transfer on behalf of a platform", async function () {
      await registry.setVerifier(verifier.address, true);

      await expect(
        registry.connect(verifier).transferOwnership(1, buyer1.address, "Platform-assisted transfer")
      ).to.emit(registry, "OwnershipTransferred");

      expect(await registry.getCurrentOwner(1)).to.equal(buyer1.address);
    });

    it("reverts if called by someone who is neither the owner nor a verifier", async function () {
      await expect(
        registry.connect(outsider).transferOwnership(1, buyer1.address, "Unauthorized attempt")
      ).to.be.revertedWith("Not current owner or authorized verifier");
    });

    it("reverts when transferring an item that does not exist", async function () {
      await expect(
        registry.connect(seller).transferOwnership(999, buyer1.address, "Bad id")
      ).to.be.revertedWith("Item does not exist");
    });
  });

  describe("flagCounterfeit", function () {
    beforeEach(async function () {
      await registry.registerItem(
        SAMPLE_ITEM.brand,
        SAMPLE_ITEM.model,
        SAMPLE_ITEM.serialHash,
        SAMPLE_ITEM.metadataURI,
        seller.address
      );
    });

    it("allows an authorized verifier to flag an item", async function () {
      await expect(registry.flagCounterfeit(1))
        .to.emit(registry, "ItemFlagged")
        .withArgs(1, owner.address);

      const item = await registry.getItem(1);
      expect(item.flaggedCounterfeit).to.equal(true);
    });

    it("reverts if a non-verifier tries to flag an item", async function () {
      await expect(registry.connect(outsider).flagCounterfeit(1)).to.be.revertedWith(
        "Not an authorized verifier"
      );
    });

    it("reverts when flagging an item that does not exist", async function () {
      await expect(registry.flagCounterfeit(999)).to.be.revertedWith("Item does not exist");
    });
  });

  describe("View functions", function () {
    it("reverts getCurrentOwner for an item with no history", async function () {
      // Item id 1 was never registered in this test #2 
      await expect(registry.getCurrentOwner(1)).to.be.revertedWith("No ownership history");
    });

    it("returns empty item struct for unregistered id", async function () {
      const item = await registry.getItem(42);
      expect(item.id).to.equal(0);
      expect(item.brand).to.equal("");
    });
  });
});
